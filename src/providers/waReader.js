/**
 * waReader.js
 * Responsabilidad única: Escuchar mensajes entrantes,
 * filtrarlos y enviarlos al motor de Debounce.
 */

const transcriptionService = require('../services/transcriptionService'); // <--- NUEVO

class WAReader {
    constructor() {
        this.client = null;
        this.onMessageReceived = null; 
    }

    init(waClient) {
        this.client = waClient;
        // this.client.on('message', (msg) => this.handleIncoming(msg)); (ya no enviamos al log, lo hace app.js)
    }



    /**
     * Filtros de exclusión mejorados (Lista Negra)
     * Deja pasar todo EXCEPTO grupos, estados y canales.
     */
    async shouldIgnore(msg) {
        const from = msg?.from;
        
        // 1. Validación básica de existencia
        if (!from) return true;

        // 2. Ignorar mis propios mensajes (para evitar bucles)
        if (msg.fromMe) return true;

        // 3. BLOQUEO DE TIPOS NO DESEADOS (Lista Negra)
        // Bloquear Estados (Status)
        if (from === 'status@broadcast') return true;
        
        // Bloquear Grupos (Terminan en @g.us)
        if (from.includes('@g.us')) return true;
        
        // Bloquear Canales/Newsletters (Terminan en @newsletter)
        if (from.includes('@newsletter')) return true;

        // Bloquear Listas de Difusión (@broadcast) - Opcional, a veces queremos responderles
        // if (from.includes('@broadcast') && from !== 'status@broadcast') return true;

        // NOTA: Eliminamos la restricción de '@c.us'. 
        // Ahora aceptamos '@c.us', '@s.whatsapp.net', '@lid', etc.

        // 4. Obtener el objeto Chat para verificar estado (Archivado/Mute)
        try {
            const chat = await msg.getChat();
            
            // Ignorar si está archivado
            if (chat.isArchived) {
                // console.log(`🚫 Ignorando mensaje de ${from} porque el chat está ARCHIVADO.`);
                return true;
            }

            // Ignorar si está silenciado
            if (chat.muteExpiration && chat.muteExpiration !== 0) {
                // console.log(`🚫 Ignorando mensaje de ${from} porque el chat está SILENCIADO.`);
                return true;
            }

        } catch (error) {
            console.error("❌ Error al obtener el chat en shouldIgnore:", error);
            // Ante la duda (si falla WhatsApp), NO ignoramos el mensaje por seguridad
            return false; 
        }

        return false;
    }




    async handleIncoming(msg) {
        // IMPORTANTE: Ahora shouldIgnore es una promesa (async), usamos await
        if (await this.shouldIgnore(msg)) return;

        // --- NUEVO: INTERCEPTOR DE AUDIO ---
        let transcription = null;
        if (msg.hasMedia && (msg.type === 'ptt' || msg.type === 'audio')) {
            console.log(`🎤 Audio detectado de ${msg.from}. Procesando...`);
            transcription = await transcriptionService.handleAudioMessage(msg);
        }
        // -----------------------------------

        // --- INICIO BLOQUE BLINDADO: Nombre y Contenido ---
        const contact = await msg.getContact();
        const nombreReal = contact.pushname || contact.name || contact.shortName || 'Cliente';
        
        // Lógica de Contenido: Priorizamos la transcripción
        let contenido = msg.body;
        
        if (transcription) {
            contenido = `[AUDIO TRANSCRITO]: ${transcription}`;
        } else if (msg.hasMedia) {
            // Si tiene media pero no es audio (o falló transcripción), mantenemos el log
            contenido = msg.type === 'ptt' ? '[AUDIO SIN PROCESAR]' : '[ARCHIVO ADJUNTO]';
        }

        const payload = {
            chatId: msg.from,
            senderName: nombreReal, // <--- DATO CLAVE para el Server
            text: contenido,        // El server espera 'text', no solo 'body'
            body: contenido,        // Mantenemos por compatibilidad
            timestamp: msg.timestamp * 1000,
            fromMe: msg.fromMe
        };
        // --- FIN BLOQUE BLINDADO ---

        console.log(`📩 Mensaje capturado de ${payload.chatId}: "${payload.body}"`);

        if (this.onMessageReceived) {
            this.onMessageReceived(payload);
        }
    }
}

module.exports = new WAReader();