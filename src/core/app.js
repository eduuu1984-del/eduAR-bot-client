const statusManager = require('./statusManager');
const whatsappService = require('../services/whatsappService');
const socketService = require('../services/socketService');
const configStore = require('../services/configStore');
const debounceEngine = require('../services/debounceEngine');
const waReader = require('../providers/waReader');
const waSender = require('../providers/waSender');

/**
 * app.js - El Director de Orquesta (Refactorizado)
 * Coordina: UI (StatusManager) <-> WhatsApp <-> Servidor (Socket)
 */
class App {
    constructor() {
        this.waWasActive = false;
    }

    init(win, userDataPath) {
        // Nota: 'win' ya no se guarda aquí, lo maneja statusManager.
        // Solo usamos userDataPath para configurar servicios.
        
        // 1. Configurar Servicio WhatsApp
        whatsappService.init(userDataPath);
        
        // 2. Escuchar Eventos de WhatsApp
        this.setupWhatsAppListeners();

        // 3. Configurar Lógica de Negocio (Mensajes y Socket)
        this.setupBusinessLogic();



        // 4. Iniciar Monitor de Red
        const networkManager = require('../services/networkManager');
        networkManager.startMonitoring();

        // 5. Reacciones Automáticas (Resiliencia)
        statusManager.on('network-change', (status) => {
            if (status === 'online') {
                this.handleNetworkRestore();
            } 
            // ELIMINADO: else { socketService.disconnect(); }
            // Dejamos que Socket.io gestione su propia reconexión interna.
            // Si cortamos manual, matamos el proceso de reconexión automática.
        });


        statusManager.log("🚀 CoreApp inicializado v2.1");
    }

    setupWhatsAppListeners() {
        // A. Cambios de Estado -> Actualizar StatusManager
        whatsappService.on('status', (status) => {
            statusManager.setWhatsApp(status);
        });

        // B. Logs -> Pasar a la UI
        whatsappService.on('log', (msg) => {
            statusManager.log(msg);
        });

        // C. QR -> Usar el canal de datos del Manager
        whatsappService.on('qr', (qr) => {
            statusManager.send('wa-qr', qr);
        });

        // D. Ready -> Validar Identidad e Inicializar
        whatsappService.on('ready', async (phone) => {
            // 1. VALIDACIÓN DE SEGURIDAD
            const currentUser = configStore.currentUser;
            
            // Si hay un usuario logueado y el número de WhatsApp NO coincide...
            if (currentUser && currentUser.phone && phone !== currentUser.phone) {
                statusManager.log(`🚨 ALERTA DE SEGURIDAD: Intento de acceso no autorizado.`);
                statusManager.log(`❌ El número escaneado (${phone}) no coincide con el usuario (${currentUser.phone}).`);
                
                // Enviamos alerta visual crítica a la UI
                statusManager.send('security-alert', { 
                    scanned: phone, 
                    expected: currentUser.phone 
                });

                // Cierre de emergencia
                await whatsappService.stop();
                return;
            }

            // 2. Si pasa la validación, procedemos normal
            waReader.init(whatsappService.internalClient);
            waSender.init(whatsappService.internalClient);
            
            // Ya no sobreescribimos el usuario, confiamos en el login del Splash
            // statusManager.setUser({ phone }); 
            
            // Intento de reconexión automática al servidor (solo si estaba desconectado)
            if (statusManager.state.network === 'online' && statusManager.state.server !== 'online') {
               this.mainWindow?.webContents.send('auto-trigger-server'); 
            }
        });




        // E. [MODIFICADO] Manejo de Muerte Súbita (Zombie) con Consciencia de Red
        whatsappService.on('health-fail', async () => {
            statusManager.log('🚑 Recibida alerta de salud. Deteniendo servicios por seguridad...');
            
            // 1. Forzamos detención para no dejar basura
            await whatsappService.stop();
            
            // 2. Esperamos un momento para liberar memoria
            await new Promise(r => setTimeout(r, 3000));
            
            // 3. ¡NUEVO! Evaluamos el entorno antes de re-arrancar a ciegas
            if (statusManager.state.network === 'online') {
                statusManager.log('🔄 Red OK. Procediendo al reinicio automático...');
                this.startWhatsApp(true); // Headless true para que no moleste visualmente
            } else {
                statusManager.log('⚠️ Sin conexión. El motor quedará en espera hasta que regrese la red.');
                // Lo dejamos en error. Cuando networkManager detecte ONLINE, invocará handleNetworkRestore()
                statusManager.setWhatsApp('error'); 
            }
        });





        // F. Mensajes Entrantes -> Delegar al Lector (Reader)
        waReader.onMessageReceived = (payload) => {
            // CHEQUEO DE PAUSA (NUEVO)
            if (statusManager.state.botPaused) {
                statusManager.log(`⏸️ Bot pausado. Ignorando mensaje de ${payload.chatId}`);
                return; // <--- AQUÍ SE DETIENE EL PROCESO
            }

            statusManager.log(`📥 Mensaje validado de ${payload.chatId}`);
            debounceEngine.addMessage(payload.chatId, payload);
        };


        // Conectamos el evento del servicio al lector
        whatsappService.on('message', (msg) => {
            // Le pasamos la "papa caliente" al especialista (waReader)
            // Él decidirá si es spam, estado, archivo, etc.
            waReader.handleIncoming(msg);
        });
    }

    setupBusinessLogic() {
        // Lógica de Socket <-> DebounceEngine (Igual que antes)
        
        debounceEngine.onBatchReady = (batch) => {
            const ok = socketService.sendToBrain({
                from: batch.chatId,
                senderName: batch.senderName, // <--- AQUÍ LO ENVIAMOS AL SERVER
                text: batch.fullText,
                history: batch.history,
                isFollowUp: batch.isFollowUp
            });
            if (ok) statusManager.log(`🚀 Enviado: ${batch.chatId}`);
            else statusManager.log(`⚠️ Socket offline. Mensaje en espera.`);
        };

        socketService.on('ai_reply', (data) => {
            const { to, text, sessionControl } = data;
            const session = debounceEngine.sessionStates.get(to) || { attempts: 0 };

            if (sessionControl === 'WAIT_DATA' && session.attempts >= 1) {
                statusManager.log(`🤫 Silencio inteligente para ${to}`);
            } else {
                waSender.send(to, text);
                statusManager.log(`✍️ Respuesta a ${to}`);
            }
            debounceEngine.setSessionState(to, sessionControl);
        });

        socketService.on('status_change', (status) => {
            statusManager.setServer(status);
        });

        // ============================================================
        // 🛠️ FIX: PUENTES DE DATOS (Socket -> UI)
        // ============================================================

        // 1. Puente para datos en VIVO (El que arregla el chat tiempo real)
        socketService.on('dashboard_update', (data) => {
            // Usamos statusManager.send para mandar el evento IPC a la ventana
            statusManager.send('dashboard_update', data);
        });

        // 2. Puente para HISTORIAL (El que arregla la carga inicial)
        socketService.on('history_update', (data) => {
            statusManager.log(`📜 Reenviando historial (${data.length} registros) a la UI.`);
            statusManager.send('history_update', data);
        });

        // ============================================================

        socketService.on('config_sync', (data) => {
            debounceEngine.updateConfig(data.config);
            statusManager.send('cfg-loaded', data);
            statusManager.log('⚙ Configuración sincronizada.');
        });




        // ============================================================
        // 🛡️ SISTEMA DE AUTO-RECUPERACIÓN DE SESIÓN (MODO KIOSCO)
        // ============================================================
        socketService.on('session_expired', async () => {
            statusManager.log("⚠️ La sesión del servidor ha caducado.");
            
            const user = configStore.currentUser;
            const savedPin = configStore.userPin; // Usamos el getter nuevo

            if (user && savedPin) {
                statusManager.log("🔄 Iniciando Auto-Login de recuperación...");
                try {
                    // Re-usamos la lógica de login existente
                    await this.login({
                        phone: user.phone,
                        pin: savedPin,
                        serverUrl: configStore.lastUrl // Usamos la URL guardada
                    });
                    statusManager.log("✅ Auto-Login exitoso. Sistema restaurado.");
                } catch (error) {
                    statusManager.log(`❌ Falló el Auto-Login: ${error.message}`);
                    statusManager.setServer('error_auth'); // Solo si falla todo, mostramos error
                }
            } else {
                statusManager.log("⛔ No hay credenciales guardadas para auto-conectar.");
                statusManager.setServer('error_auth');
            }
        });




    }

    // --- ACCIONES PÚBLICAS (Llamadas desde main.js vía IPC) ---

    async startWhatsApp(headless) {
        // [NUEVO] Obtenemos el usuario actual para definir la sesión
        const user = configStore.currentUser;
        
        if (!user || !user.phone) {
            statusManager.log("⛔ Error: No hay usuario identificado para iniciar sesión.");
            return;
        }

        this.waWasActive = true;
        // [MODIFICADO] Pasamos el teléfono (user.phone) como segundo argumento
        await whatsappService.start(headless, user.phone);
    }

    async disconnectAll(isManual = false) {
        if (isManual) this.waWasActive = false;
        
        socketService.disconnect();
        await whatsappService.stop();
        statusManager.log("🛑 Servicios detenidos.");
    }


    async stopWhatsAppOnly() {
        this.waWasActive = false; // Marcamos que el usuario lo apagó voluntariamente
        await whatsappService.stop();
        statusManager.log("🛑 Motor de WhatsApp detenido (Servidor sigue activo).");
    }


    togglePause() {
        const newState = !statusManager.state.botPaused;
        statusManager.setBotPaused(newState);
    }


    /**
     * LOGIN REAL (BLINDADO): Maneja respuestas HTML/Error sin explotar
     */
    async login({ phone, pin, serverUrl }) {
        statusManager.log(`🔐 Intentando login en ${serverUrl}...`);

        try {
            const targetUrl = serverUrl.replace(/\/+$/, '');
            
            // 1. Petición con timeout para no quedar colgado eternamente
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 10000); // 10s máximo

            const res = await fetch(`${targetUrl}/api/tenant/connect`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ phone, pin }),
                signal: controller.signal
            }).finally(() => clearTimeout(timeout));

            // 2. LEER TEXTO CRUDO PRIMERO (Para evitar el crash "Unexpected token <")
            const rawText = await res.text();

            // 3. Intentar parsear JSON
            let json;
            try {
                json = JSON.parse(rawText);
            } catch (e) {
                // Si falla el parseo, es porque el servidor devolvió HTML (Error 404, 500, o Proxy)
                throw new Error(`El servidor devolvió una respuesta inválida (No es JSON). Posible error 404/500.`);
            }

            // 4. Verificar estado HTTP
            if (!res.ok) {
                throw new Error(json.error || `Error del servidor (${res.status})`);
            }

            // 5. Login Exitoso
            const userName = json.user?.name || 'Usuario';
            configStore.setServerUrl(targetUrl);
            // [CORREGIDO] Ahora le entregamos el 'pin' a la billetera
            configStore.setSession(json.sessionToken, phone, userName, pin);

            await socketService.connect();
            
            statusManager.log(`✅ Bienvenido, ${userName}.`);
            return { success: true, user: configStore.currentUser };

        } catch (e) {
            statusManager.log(`❌ Error de Login: ${e.message}`);
            throw e; 
        }
    }

    /**
     * Cambio rápido de servidor (Seamless Switch)
     */
    async switchServer(newUrl) {
        if (newUrl === configStore.lastUrl) return;

        statusManager.log(`🔄 Cambiando a servidor: ${newUrl}`);
        
        // 1. Desconectar Socket actual
        socketService.disconnect();
        
        // 2. Actualizar Configuración
        configStore.setServerUrl(newUrl);

        // 3. Reconectar (SocketService usará la nueva URL automáticamente)
        await socketService.connect();
    }

    async hardReset() {
        // 1. Identificar a quién vamos a borrar antes de desconectar
        const user = configStore.currentUser;
        const phone = user ? user.phone : null;

        // 2. Detener todo
        await this.disconnectAll(true);

        // 3. Delegar el borrado al servicio (que maneja las rutas dinámicas)
        if (phone) {
            await whatsappService.deleteSession(phone);
            statusManager.log("✅ Sesión local eliminada correctamente.");
            
            // Opcional: Recargar la ventana para limpiar estado visual
            // if (this.mainWindow) this.mainWindow.reload();
        } else {
            statusManager.log("⚠️ No se pudo identificar la sesión a borrar (Usuario no logueado).");
        }
    }

    // Método para manejo de reconexión de red (Lo llamaremos desde el nuevo Monitor en el paso 4)
    async handleNetworkRestore() {
        statusManager.log("🔄 Red restaurada. Verificando servicios...");
        
        // 1. Reconectar Socket si tenemos sesión
        if (configStore.sessionToken && statusManager.state.server !== 'online') {
            statusManager.log("🔄 Reintentando conexión al Servidor...");
            await socketService.connect();
        }

        // 2. ¿WhatsApp necesita ayuda?
        // Puppeteer suele recuperarse solo, pero si estaba desconectado por error de red,
        // aquí podríamos intentar reiniciarlo si la variable 'this.waWasActive' es true.
        if (this.waWasActive && statusManager.state.whatsapp === 'error') {
            statusManager.log("🔄 Reintentando arrancar WhatsApp...");
            this.startWhatsApp(false); // OJO: Chequear si headless debe ser true o false según config
        }
    }
}

module.exports = new App();