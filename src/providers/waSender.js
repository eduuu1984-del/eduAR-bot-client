/**
 * waSender.js
 * Responsabilidad única: Despachar mensajes de WhatsApp
 * con gestión de errores y demoras de seguridad.
 */

class WASender {
    constructor() {
        this.client = null;
    }

    init(waClient) {
        this.client = waClient;
    }

    /**
     * Ejecuta el envío con un pequeño retraso para simular comportamiento humano
     */
    async send(to, text) {
        try {
            if (!this.client || !to || !text) return false;

            // Pequeña pausa de seguridad antes de enviar
            await new Promise(r => setTimeout(r, 1200)); 

            await this.client.sendMessage(to, text);
            console.log(`✅ Respuesta enviada con éxito a ${to}`);
            return true;
        } catch (error) {
            console.error(`❌ Error crítico al enviar a ${to}:`, error.message);
            return false;
        }
    }
}

module.exports = new WASender();