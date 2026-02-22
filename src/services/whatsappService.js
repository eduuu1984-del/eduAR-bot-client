const { Client, LocalAuth } = require('whatsapp-web.js');
const path = require('path');
const fs = require('fs');
const EventEmitter = require('events');

/**
 * Servicio dedicado a la gestión del cliente de WhatsApp (Puppeteer)
 */
class WhatsAppService extends EventEmitter {
    constructor() {
        super();
        this.client = null;
        this.isInitializing = false;
    }

    /**
     * Busca el ejecutable de Chrome de forma inteligente
     */
    getChromePath() {
        const { app } = require('electron');
        
        // 1. Ruta de PRODUCCIÓN (resources/app.asar.unpacked/...)
        // Nota: Ajusta 'puppeteer-bin' según donde tu builder ponga los binarios reales
        let basePaths = [
            path.join(path.dirname(app.getPath('exe')), 'resources', 'app.asar.unpacked', 'puppeteer-bin'),
            path.join(app.getAppPath(), 'puppeteer-bin')
        ];

        for (const basePath of basePaths) {
            const chromeFolder = path.join(basePath, 'chrome');
            if (fs.existsSync(chromeFolder)) {
                try {
                    const folders = fs.readdirSync(chromeFolder);
                    const winFolder = folders.find(f => f.startsWith('win64-'));
                    if (winFolder) {
                        return path.join(chromeFolder, winFolder, 'chrome-win64', 'chrome.exe');
                    }
                } catch (e) { console.error("Error buscando Chrome:", e); }
            }
        }
        return null; 
    }





    /**
     * [NUEVO] Elimina archivos "basura" que causan pestañas duplicadas y bloqueos
     * Mantiene intactas las Cookies y LocalStorage (La sesión de WA).
     */
    sanitizeSession(phoneNumber) {
        if (!phoneNumber) return;
        
        // Ruta base: .../.wwebjs_auth/session-549...
        const sessionBase = path.join(this.userDataPath, '.wwebjs_auth', `session-${phoneNumber}`);
        const defaultFolder = path.join(sessionBase, 'Default');

        // 1. Archivos de Bloqueo (En la raíz del perfil)
        const lockFiles = ['SingletonLock', 'SingletonSocket', 'SingletonCookie'];
        lockFiles.forEach(file => {
            const p = path.join(sessionBase, file);
            if (fs.existsSync(p)) {
                try { fs.unlinkSync(p); } catch (e) {}
            }
        });

        // 2. Archivos de Restauración de Pestañas (Dentro de 'Default')
        // Al borrarlos, Chrome olvida qué tenía abierto antes -> Arranca limpio.
        const restoreFiles = [
            'Last Session', 'Last Tabs', 
            'Current Session', 'Current Tabs'
        ];
        
        restoreFiles.forEach(file => {
            const p = path.join(defaultFolder, file);
            if (fs.existsSync(p)) {
                try { fs.unlinkSync(p); } catch (e) {}
            }
        });
        
        this.emit('log', '✨ Sesión sanitizada (Pestañas viejas eliminadas).');
    }








    async init(userDataPath) {
        this.userDataPath = userDataPath;
    }

    async start(headless = false, phoneNumber) {
        if (!phoneNumber) throw new Error("Se requiere número de teléfono para iniciar sesión.");
        
        if (this.isInitializing) return;
        this.isInitializing = true;

        // Emitimos estado 'loading'
        this.emit('status', 'loading');
        this.emit('log', '🧹 Mantenimiento preventivo de sesión...');
        
        // 1. Borrar archivos de restauración de pestañas
        this.sanitizeSession(phoneNumber);

        // --- INICIO LOOP INTELIGENTE DE REINTENTO ---
        let attempts = 0;
        const maxAttempts = 3;

        while (attempts < maxAttempts) {
            try {
                if (attempts > 0) {
                    this.emit('log', `🔄 Reintento de arranque (${attempts}/${maxAttempts})... Esperando liberación de disco.`);
                    await new Promise(r => setTimeout(r, 4000)); // 4 seg de respiro para que Chrome suelte la carpeta
                }




                this.emit('log', '🚀 Inicializando Motor WhatsApp...');

                this.client = new Client({
                    authStrategy: new LocalAuth({
                        clientId: phoneNumber,
                        dataPath: path.join(this.userDataPath, '.wwebjs_auth')
                    }),
                    puppeteer: { 
                        headless: headless, 
                        executablePath: this.getChromePath(),
                        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
                        args: [
                            '--no-sandbox',
                            '--disable-setuid-sandbox',
                            '--disable-session-crashed-bubble',
                            '--disable-restore-session-state',
                            '--no-first-run',
                            '--disable-infobars',
                            '--no-default-browser-check',
                            '--disable-blink-features=AutomationControlled',
                            '--disable-background-timer-throttling',
                            '--disable-backgrounding-occluded-windows',
                            '--disable-renderer-backgrounding',
                            '--disable-features=CalculateNativeWinOcclusion'
                        ]
                    }
                });

                this.setupEvents();

                await this.client.initialize();
                
                // --- INICIO PATOVICA DE PESTAÑAS (El Escudo Activo) ---
                try {
                    if (this.client.pupBrowser && this.client.pupPage) {
                        // Obtenemos TODAS las pestañas que Chromium decidió abrir
                        const pages = await this.client.pupBrowser.pages();
                        let closedCount = 0;
                        
                        for (const page of pages) {
                            // Si la pestaña NO es nuestra instancia oficial de whatsapp-web.js...
                            if (page !== this.client.pupPage) {
                                // ...la aniquilamos silenciosamente
                                await page.close().catch(() => {}); 
                                closedCount++;
                            }
                        }
                        
                        if (closedCount > 0) {
                            this.emit('log', `🥷 Escudo Activo: ${closedCount} pestaña(s) intrusa(s) eliminada(s) al vuelo.`);
                        }
                    }
                } catch (err) {
                    console.error("Error en Escudo de Pestañas:", err);
                }
                // --- FIN PATOVICA ---

                this.emit('log', '🌐 Navegador blindado. Esperando sincronización...');
                
                // Si llegamos aquí, arrancó perfecto. Rompemos el bucle y la función termina exitosamente.
                return; 

            } catch (e) {

                attempts++;
                
                // Detectamos si el error es porque el Chromium anterior sigue cerrándose
                const isLockedError = e.message.includes('already running') || e.message.includes('userDataDir');
                
                if (isLockedError && attempts < maxAttempts) {
                    this.emit('log', `⚠️ Bloqueo de sesión detectado. Ejecutando limpieza activa antes de reintentar...`);
                    // [NUEVO] Aseguramos que nuestra propia instancia no sea la que esté trabando
                    await this.stop();
                    // Al no haber un 'return' aquí, el bucle while vuelve a empezar tras la pausa de 4s (al inicio del while).
                } else {
                    // Si el error es otro (Ej: Sin Internet DNS_PROBE), o nos quedamos sin intentos
                    this.emit('log', `❌ Error fatal al iniciar: ${e.message}`);
                    
                    // [NUEVO] EL FRANCOTIRADOR: Si Chromium arrancó pero falló la red, lo matamos para no crear un Zombie
                    await this.stop();
                    
                    // Aseguramos que el estado final quede en error (stop() lo deja en disconnected)
                    this.emit('status', 'error');
                    this.isInitializing = false;
                    return; 
                }
            }
        }
        // --- FIN LOOP ---




    }

    setupEvents() {
        this.client.on('qr', (qr) => {
            this.emit('qr', qr);
            this.emit('log', '🔑 QR Generado. Escanéalo.');
        });

        this.client.on('loading_screen', (percent, message) => {
            this.emit('log', `⏳ Cargando: ${percent}% - ${message}`);
        });

        this.client.on('authenticated', () => {
            this.emit('log', '🔐 Autenticado. Esperando sincronización...');
        });

        this.client.on('ready', () => {
            this.isInitializing = false;

            // --- NUEVO: Iniciamos el latido ---
            this.startHealthCheck(); 
            // ----------------------------------

            const user = this.client.info.wid.user;
            this.emit('ready', user);
            this.emit('log', `✨ WhatsApp Listo: ${user}`);
            this.emit('status', 'ready');
        });

        this.client.on('disconnected', (reason) => {
            this.emit('log', `🛑 Desconectado: ${reason}`);
            this.emit('status', 'disconnected');
            this.isInitializing = false;
        });
        
        // Propagación de mensajes para el Reader
        this.client.on('message', (msg) => this.emit('message', msg));
    }

    /**
     * [NUEVO] Elimina la carpeta de sesión específica del usuario (Hard Reset seguro)
     */
    async deleteSession(phoneNumber) {
        if (!phoneNumber) return;
        // LocalAuth con clientId crea carpetas con prefijo 'session-'
        const sessionPath = path.join(this.userDataPath, '.wwebjs_auth', `session-${phoneNumber}`);
        
        this.emit('log', `🗑️ Borrando sesión local de: ${phoneNumber}...`);
        
        try {
            if (fs.existsSync(sessionPath)) {
                fs.rmSync(sessionPath, { recursive: true, force: true });
                this.emit('log', '✅ Archivos de sesión eliminados.');
            } else {
                this.emit('log', '⚠️ No se encontró carpeta de sesión para borrar.');
            }
        } catch (e) {
            this.emit('log', `❌ Error borrando sesión: ${e.message}`);
        }
    }







    /**
     * [NUEVO] Monitor de Salud (Heartbeat)
     * Verifica cada 20s si el navegador responde y si WhatsApp Web sigue cargado.
     */
    startHealthCheck() {
        this.stopHealthCheck(); // Limpiar anterior si existe
        this.checkFailures = 0;

        this.emit('log', '❤️ Monitor de Salud Inteligente iniciado.');

        const ping = async () => {
            if (!this.client) return;

            let nextCheckDelay = 20000; // Ritmo normal: 20 segundos

            try {
                if (!this.client.pupPage) throw new Error("La página del navegador no está accesible");

                const isAlive = await this.client.pupPage.evaluate(() => {
                    return document.readyState === 'complete' && typeof window.Store !== 'undefined';
                });

                if (isAlive) {
                    this.checkFailures = 0; // Reset si está vivo
                } else {
                    throw new Error("WhatsApp Web no responde (window.Store undefined)");
                }

            } catch (error) {
                const errorMsg = error.message || "";
                
                // 1. FAST-FAIL: Detección de suspensión de Windows o crash violento
                const isFatal = errorMsg.includes('detached Frame') || 
                                errorMsg.includes('Target closed') || 
                                errorMsg.includes('Session closed');

                if (isFatal) {
                    this.emit('log', `⚠️ Corte físico detectado (Suspensión/Crash): ${errorMsg}`);
                    this.checkFailures = 3; // Muerte súbita directa (Strike 3 automático)
                } else {
                    // 2. FALLO SUAVE: WhatsApp está lento o tildado
                    this.checkFailures++;
                    this.emit('log', `⚠️ Fallo de latido (${this.checkFailures}/3): ${errorMsg}`);
                    nextCheckDelay = 5000; // Aceleramos el pulso a 5 segundos para confirmar rápido
                }

                if (this.checkFailures >= 3) {
                    this.emit('log', '💀 EL MOTOR ESTÁ ZOMBIE. Solicitando reinicio de emergencia...');
                    this.emit('health-fail'); 
                    return; // Terminamos el ciclo aquí
                }
            }

            // Programar el siguiente latido con el tiempo calculado
            this.healthTimeout = setTimeout(ping, nextCheckDelay);
        };

        // Arrancamos el primer latido a los 20 segundos
        this.healthTimeout = setTimeout(ping, 20000);
    }

    stopHealthCheck() {
        if (this.healthTimeout) {
            clearTimeout(this.healthTimeout);
            this.healthTimeout = null;
        }
        // Mantenemos esto por seguridad en la transición
        if (this.healthInterval) {
            clearInterval(this.healthInterval);
            this.healthInterval = null;
        }
    }







    // [NUEVO] Cierra pestañas internas suavemente para evitar que Chrome crea que crasheó
    async closeInternalPages() {
        if (!this.client || !this.client.pupBrowser) return;
        try {
            const pages = await this.client.pupBrowser.pages();
            if (pages.length > 0) {
                this.emit('log', `🧹 Cerrando ${pages.length} pestañas internas...`);
                // Cerramos todas las pestañas en paralelo
                await Promise.all(pages.map(page => page.close().catch(() => {})));
            }
        } catch (e) {
            // Ignoramos errores aquí (best-effort)
        }
    }






    async stop() {
        this.stopHealthCheck(); // Detener monitor primero

        let browserPid = null;

        if (this.client) {
            // 1. RASTREO: Capturamos el ID del proceso a nivel sistema operativo antes de hacer nada
            if (this.client.pupBrowser) {
                const childProcess = this.client.pupBrowser.process();
                if (childProcess) browserPid = childProcess.pid;
            }

            // 2. Cierre suave de pestañas
            await this.closeInternalPages();

            this.emit('log', '⏳ Destruyendo proceso navegador...');
            try {
                // 3. Intento de cierre diplomático por Puppeteer
                await this.client.destroy();
            } catch (e) { 
                console.error("Error al cerrar Puppeteer:", e); 
            }
            this.client = null;
        }
        
        // 4. EL FRANCOTIRADOR (Limpieza extrema)
        if (browserPid) {
            try {
                // process.kill en Windows manda una señal SIGTERM nativa para forzar la muerte del proceso
                process.kill(browserPid);
                this.emit('log', `🔫 Proceso zombie eliminado a la fuerza (PID: ${browserPid}).`);
            } catch (e) {
                // Si process.kill arroja un error (ej. ESRCH), significa que el proceso ya no existe.
                // Es decir, Chromium se cerró diplomáticamente y por las buenas. ¡Ignoramos el error!
            }
        }

        this.isInitializing = false;
        this.emit('status', 'disconnected');
    }




    // Getter para que waReader/waSender puedan usar el cliente
    get internalClient() {
        return this.client;
    }
}

module.exports = new WhatsAppService();