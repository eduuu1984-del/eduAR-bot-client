const { autoUpdater } = require("electron-updater");
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const coreApp = require('./src/core/app');
const logger = require('./src/utils/logger');
const configStore = require('./src/services/configStore'); // Importamos store aquí
const statusManager = require('./src/core/statusManager'); // <--- NUEVO

let mainWindow;

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1100, height: 850,
        webPreferences: { nodeIntegration: true, contextIsolation: false },
        show: false // Oculto hasta que cargue para evitar parpadeos
    });

    mainWindow.loadFile('index.html');
    
    // Inicializar Logger y Core (pero NO arrancar WhatsApp aún)
    logger.init(mainWindow);
    statusManager.init(mainWindow); // <--- NUEVO: Vinculamos el cerebro

    const userDataPath = app.getPath('userData');
    
    // Solo pasamos la ventana y rutas, no iniciamos lógica de negocio
    // NOTA: En el futuro coreApp dejará de recibir mainWindow
    coreApp.init(mainWindow, userDataPath);

    mainWindow.once('ready-to-show', () => {
        mainWindow.show();
        // Enviamos perfiles guardados a la UI para el Splash Screen
        mainWindow.webContents.send('init-splash', configStore.savedProfiles);
    });

    // Carga de lista de servidores (Independiente del usuario)
    mainWindow.webContents.on('did-finish-load', async () => {
        const networkManager = require('./src/services/networkManager');
        const list = await networkManager.getServerPool();
        if (list && list.length > 0) {
            mainWindow.webContents.send('update-server-list', list);
        }
    });

    // Manejo de Cierre Seguro (Con Graceful Shutdown y Timeout)
    mainWindow.on('close', async (e) => {
        // Si no hay usuario logueado, cerramos directo
        if (!configStore.currentUser) return;

        e.preventDefault();

        // Evita que el usuario haga spam de clics en la "X" mientras ya se está cerrando
        if (app.isQuitting) return; 

        const choice = dialog.showMessageBoxSync(mainWindow, {
            type: 'question',
            buttons: ['Salir', 'Cancelar'],
            title: 'Confirmación',
            message: '¿Cerrar WhaIA de forma segura? Esto limpiará las pestañas para el próximo inicio.'
        });

        if (choice === 0) {
            app.isQuitting = true; // Bloqueamos nuevos intentos de cierre
            
            // 1. Mandamos orden a la UI para mostrar el Spinner a pantalla completa
            mainWindow.webContents.send('show-shutdown-screen', 'Deteniendo servicios y limpiando motor...');

            try {
                // 2. TIMEOUT RACE: Le damos 15 segundos al motor para cerrar pestañas.
                // Si Puppeteer está trabado, gana el timeout y fuerza el cierre igual.
                const shutdownTask = coreApp.disconnectAll(true);
                const timeoutTask = new Promise((_, reject) => 
                    setTimeout(() => reject(new Error("Timeout de cierre excedido")), 15000)
                );

                await Promise.race([shutdownTask, timeoutTask]);
            } catch (error) {
                console.error("Cierre forzado por contingencia:", error.message);
            } finally {
                // 3. Matamos la ventana y el proceso sin importar qué pasó
                mainWindow.destroy();
                app.quit();
            }
        }
    });

    setupAutoUpdater();
}






function setupAutoUpdater() {
    // Configuración base
    autoUpdater.autoDownload = true; 
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.checkForUpdatesAndNotify();

    // 1. Buscando actualización
    autoUpdater.on('checking-for-update', () => {
        mainWindow.webContents.send('updater-status', { status: 'checking' });
    });

    // 2. Actualización encontrada
    autoUpdater.on('update-available', (info) => {
        mainWindow.webContents.send('log', `📥 Actualización disponible (v${info.version}). Preparando descarga...`);
        mainWindow.webContents.send('updater-status', { status: 'available', info });
    });

    // 3. No hay actualización
    autoUpdater.on('update-not-available', () => {
        mainWindow.webContents.send('updater-status', { status: 'not-available' });
    });

    // 4. Error en el proceso
    autoUpdater.on('error', (err) => {
        mainWindow.webContents.send('log', `❌ Error en auto-updater: ${err.message}`);
        mainWindow.webContents.send('updater-status', { status: 'error', error: err.message });
    });

    // 5. Progreso de descarga (crucial para la barra de carga en UI)
    autoUpdater.on('download-progress', (progressObj) => {
        mainWindow.webContents.send('updater-progress', progressObj);
    });

    // 6. Descarga completada
    autoUpdater.on('update-downloaded', (info) => {
        mainWindow.webContents.send('log', `✅ Actualización v${info.version} lista para instalar.`);
        mainWindow.webContents.send('updater-status', { status: 'downloaded', info });
    });
}






app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });


// --- GESTIÓN DE IDENTIDAD Y NAVEGACIÓN (IPC) ---

// 1. Login Real desde el Splash
ipcMain.on('login-attempt', async (event, credentials) => {
    // credentials = { phone, pin, serverUrl }
    try {
        // [MODIFICADO] Guardamos el usuario CON PIN antes de intentar conectar
        // Esto asegura que si el login falla a medias, ya tenemos los datos
        configStore.loginUser(credentials.phone, credentials.pin); // <--- NUEVA LÍNEA CLAVE

        const result = await coreApp.login(credentials);
        
        event.reply('login-success', result.user);
        
        const networkManager = require('./src/services/networkManager');
        networkManager.startMonitoring();

    } catch (error) {
        console.error("Login fallido:", error.message);
        event.reply('login-error', error.message);
    }
});

// Nuevo: Cambio de servidor rápido
ipcMain.on('switch-server', async (event, newUrl) => {
    await coreApp.switchServer(newUrl);
});



// 2. Olvidar cuenta / Cerrar Sesión (BLINDADO)
ipcMain.on('logout-request', async () => { // <--- Agregamos ASYNC
    // A. Detenemos servicios (Socket y WhatsApp) para liberar puertos y memoria
    await coreApp.disconnectAll(true); 
    
    // B. Borramos la sesión activa del config
    configStore.logout(); 

    // C. Recargamos la ventana (Ahora sí, limpia)
    mainWindow.reload();

    // D. Restaurar Splash Screen al terminar carga
    mainWindow.webContents.once('did-finish-load', () => {
        const savedProfiles = configStore.savedProfiles;
        mainWindow.webContents.send('init-splash', savedProfiles);
    });
});


// 3. Eliminar perfil guardado
ipcMain.on('delete-profile', (event, phone) => {
    const updatedList = configStore.removeProfile(phone);
    // Refrescamos la lista en la UI inmediatamente
    event.reply('init-splash', updatedList);
});


// --- CANALES DE COMUNICACIÓN DEL BOT (IPC) ---

ipcMain.on('init-wa', (event, headless) => {
    // Validamos que haya usuario antes de permitir esto
    if (!configStore.currentUser) {
        return logger.error("⛔ Intento de iniciar WhatsApp sin usuario identificado.");
    }
    coreApp.startWhatsApp(headless);
});

ipcMain.on('connect-pin', async (event, data) => {
    try {
        await coreApp.connectWithPin(data);
    } catch (err) {
        logger.error(`Error de conexión: ${err.message}`);
    }
});

ipcMain.on('disconnect-server', () => {
    const socketService = require('./src/services/socketService');
    socketService.disconnect();
});

ipcMain.on('disconnect-all', async () => {
    await coreApp.disconnectAll(true);
});

ipcMain.on('hard-reset', async () => {
    await coreApp.hardReset();
});

ipcMain.on('network-status', async (event, status) => {
    // Solo actuamos si hay usuario logueado
    if(configStore.currentUser) {
        if (status === 'offline') {
            await coreApp.disconnectAll(false); 
        } else {
            setTimeout(() => coreApp.handleNetworkRestore(), 3000);
        }
    }
});

ipcMain.on('stop-wa-only', async () => {
    await coreApp.stopWhatsAppOnly();
});


// Activar/Desactivar Pausa (Standby)
ipcMain.on('toggle-pause', () => {
    coreApp.togglePause();
});


// En main.js, sección "CANALES DE COMUNICACIÓN"

ipcMain.on('get-history', () => {
    const socketService = require('./src/services/socketService');
    // Esto llamará a la función getHistory() que ya tienes en socketService.js
    socketService.getHistory();
});

// 4. Control de Audio (Microfono)
ipcMain.on('toggle-audio', (event, value) => {
    configStore.setProcessAudio(value);
    // Confirmamos al renderer (útil si hay varias ventanas)
    event.reply('audio-state-sync', configStore.processAudio);
});



// 5. Control de Actualizaciones (Auto-Updater)
ipcMain.on('install-update', async () => {
    // Si hay un usuario logueado, cerramos motores de forma segura igual que al presionar la "X"
    if (configStore.currentUser) {
        mainWindow.webContents.send('show-shutdown-screen', 'Deteniendo motores para actualizar...');
        try {
            const shutdownTask = coreApp.disconnectAll(true);
            const timeoutTask = new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout de cierre excedido")), 15000));
            await Promise.race([shutdownTask, timeoutTask]);
        } catch (error) {
            console.error("Cierre forzado pre-actualización:", error.message);
        }
    }

    // Flag vital: Evita que el evento 'close' de la ventana dispare el prompt de "¿Seguro quieres salir?"
    app.isQuitting = true; 
    
    // Dispara el cierre y lanza el instalador
    autoUpdater.quitAndInstall();
});
