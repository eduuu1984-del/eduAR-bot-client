const socketService = require('./socketService');
const logger = require('../utils/logger'); 

class TranscriptionService {

    async handleAudioMessage(msg) {
        // 0. Chequeo de Interruptor Maestro
        if (!require('./configStore').processAudio) {
            logger.log("🔇 Audio ignorado (Procesamiento desactivado por usuario).");
            return "[AUDIO IGNORADO POR CONFIGURACIÓN]";
        }

        // 1. Validación de Duración (Límite de Negocio: 20s)
        // Esto ahorra datos y costos de API antes de siquiera intentar subirlo.
        const duration = msg.duration || 0; // Viene en segundos desde WhatsApp
        const MAX_DURATION = 15; // <--- [MODIFICADO] Límite estricto
        
        if (duration > MAX_DURATION) {
            logger.log(`⚠️ Audio omitido: Excede duración permitida (${duration}s > ${MAX_DURATION}s)`);
            // Retornamos un texto explicativo para que quede registro en el chat (opcional)
            return "[AUDIO OMITIDO: Supera los 15 segundos]"; 
        }

        try {
            logger.log(`🎤 Audio válido (${duration}s). Enviando al Server...`);
            
            // 2. Descargar binario (Base64) desde WhatsApp Web
            const media = await msg.downloadMedia();
            
            if (!media || !media.data) {
                logger.error("❌ Error: Audio vacío o corrupto.");
                return null;
            }

            // 3. Delegar al Servidor vía Socket
            // Enviamos media.data (que es el base64 del archivo)
            const text = await socketService.transcribeAudio(media.data, duration);

            if (text) {
                logger.log(`✅ Transcripción recibida: "${text.substring(0, 30)}..."`);
                return text; // Esto es lo que el bot "leerá" como mensaje del usuario
            } else {
                return null; // Falló en el server o timeout (El bot lo ignorará)
            }

        } catch (error) {
            logger.error(`❌ Error procesando audio en cliente: ${error.message}`);
            return null;
        }
    }
}

module.exports = new TranscriptionService();