const io = require('socket.io-client');
const networkManager = require('./networkManager');
const configStore = require('./configStore');

/**
 * socketService.js
 * Gestiona la conexión en tiempo real, autenticación y
 * comunicación bidireccional con el Cerebro.
 */

class SocketService {
    constructor() {
        this.socket = null;
        this.handlers = new Map();
    }

    async connect() {
        if (this.socket?.connected) return;

        // 1. Buscamos el mejor servidor disponible (Failover)
        const targetUrl = await networkManager.findBestServer();
        const token = configStore.sessionToken;

        if (!targetUrl || !token) {
            console.error("❌ No se puede conectar: Falta URL activa o Token.");
            return;
        }

        console.log(`🔌 Conectando a: ${targetUrl}...`);

        this.socket = io(targetUrl, {
            query: { sessionToken: token },
            transports: ['websocket'],
            reconnection: true,
            reconnectionAttempts: Infinity
        });

        this.setupEventListeners();
    }

    setupEventListeners() {
        this.socket.on('connect', () => {
            console.log("🌐 ¡Conexión establecida con el Cerebro!");
            this.emitInternal('status_change', 'online');
        });

        // NUEVO: Detectar desconexión inmediata
        this.socket.on('disconnect', (reason) => {
            console.warn("🔌 Socket desconectado:", reason);
            this.emitInternal('status_change', 'offline');
        });

        // NUEVO: Log de reintento
        this.socket.on('reconnect_attempt', () => {
            console.log("🔄 Intentando reconectar al servidor...");
            this.emitInternal('status_change', 'connecting');
        });


        this.socket.on('connect_error', (err) => {
            // Solo notificamos. Dejamos que Socket.io gestione el reintento (backoff)
            // No llamamos a this.connect() manualmente aquí para evitar bucles.
            console.error(`⚠️ Error de conexión (Reintentando en fondo...): ${err.message}`);
            this.emitInternal('status_change', 'offline');
        });


        // Escuchar respuestas de la IA desde el servidor
        this.socket.on('wa_reply', (data) => {
            this.emitInternal('ai_reply', data);
        });


        // Configuración remota enviada por el servidor
        this.socket.on('config_inicial', (data) => {
            this.emitInternal('config_sync', data);
        });



        // --- NUEVO: ACTUALIZACIÓN EN VIVO (User + Bot/Silencio) ---
        this.socket.on('dashboard_update', (data) => {
            // --- CHIVATO 2: LLEGADA AL PROCESO MAIN --- ya funciona asi lo comentamos para no cargar el log
            // console.log("🔥 [MAIN PROCESS] Recibido dashboard_update. Datos:", data);
            
            // data = { input_usuario, output_bot, meta, ... }
            console.log("📡 Interacción procesada recibida del servidor.");
            this.emitInternal('dashboard_update', data);
        });




        // --- NUEVO: Recepción de Historial ---
        this.socket.on('history_feed', (data) => {
            console.log(`📜 Historial recibido: ${data.length} mensajes.`);
            this.emitInternal('history_update', data);
        });


        // [MODIFICADO] Manejo Inteligente de Vencimiento
        this.socket.on('auth_error', (data) => {
            console.warn("⛔ Token Vencido/Rechazado:", data.motivo);
            
            // 1. Pausamos intentos del socket (para no banearnos por spam)
            if (this.socket) this.socket.io.reconnection(false);
            
            // 2. Avisamos a la App que necesitamos un Login Fresco
            this.emitInternal('session_expired'); 
        });

    }






    /**
     * Solicita al servidor los últimos mensajes guardados
     */
    getHistory() {
        if (this.socket && this.socket.connected) {
            console.log("📡 Solicitando historial al servidor...");
            this.socket.emit('get_history');
        } else {
            console.warn("⚠️ No se puede pedir historial: Socket desconectado.");
        }
    }




    /**
     * Envía un paquete de mensajes agrupados al Cerebro
     */
    sendToBrain(payload) {
        if (this.socket?.connected) {
            this.socket.emit('wa_message', payload);
            return true;
        }
        return false;
    }

    // Sistema de eventos interno para que app.js se entere de lo que pasa
    on(event, handler) { this.handlers.set(event, handler); }
    emitInternal(event, data) {
        if (this.handlers.has(event)) this.handlers.get(event)(data);
    }




    /**
     * [NUEVO] Solicita transcripción al Servidor (Round-Trip)
     * Envía el buffer y espera el texto en el callback (ack).
     */
    async transcribeAudio(audioData, duration) {
        if (!this.socket || !this.socket.connected) {
            console.warn("⚠️ Socket desconectado. No se puede transcribir audio.");
            return null;
        }

        return new Promise((resolve) => {
            // Emitimos evento y esperamos respuesta inmediata del server
            this.socket.emit('req_transcribe', { audio: audioData, duration }, (response) => {
                if (response && response.text) {
                    resolve(response.text);
                } else {
                    console.error("❌ Error transcripción Server:", response?.error || 'Sin respuesta');
                    resolve(null);
                }
            });

            // Timeout de seguridad (15s) para no dejar colgado el proceso
            setTimeout(() => resolve(null), 15000);
        });
    }




    // NUEVO: Método para forzar la desconexión
    disconnect() {
        if (this.socket) {
            this.socket.disconnect(); // Corta el enlace con el servidor
            this.socket = null; // Limpia la instancia
            console.log("🔌 Socket desconectado manualmente por el usuario.");
            this.emitInternal('status_change', 'offline');
        }
    }
}

module.exports = new SocketService();