const logger = require('../utils/logger');

/**
 * debounceEngine.js
 * Gestiona el agrupamiento de mensajes por Tiers y el control de inactividad.
 * Ahora con logs integrados para la interfaz de usuario.
 */

class DebounceEngine {
    constructor() {
        this.chatStates = new Map();     
        this.timers = new Map();         
        this.sessionStates = new Map();  
        this.config = null;              
        this.onBatchReady = null;        
    }

    /**
     * NUEVO: Quita acentos y pasa a minúsculas para una detección infalible
     */
    normalizeText(text) {
        return text.normalize("NFD")
                   .replace(/[\u0300-\u036f]/g, "")
                   .toLowerCase();
    }

    updateConfig(newConfig) {
        this.config = {
            keywords: newConfig.keywords || [],
            sessionMinutes: newConfig.sessionMinutes || 60,
            typingExtension: newConfig.typingExtensionSeconds || 20,
            tiers: newConfig.debounceTiers || []
        };
    }

    /**
     * Modificado para gestionar el contador de intentos y silencios
     */
    setSessionState(chatId, state) {
        const currentState = this.sessionStates.get(chatId) || { status: 'CLOSE', attempts: 0 };
        
        if (state === 'WAIT_DATA') {
            currentState.status = 'WAIT_DATA';
            currentState.attempts += 1;
            
            // Si es el segundo intento, activamos el modo silencioso
            if (currentState.attempts >= 2) {
                logger.log(`🤫 [${chatId}] Esperando mensajes nuevamente en busca de la informacion faltante...`);
            } else {
                logger.log(`⏳ [${chatId}] Informacion faltante solicitada, esperando mensajes...`);
            }
        } else {
            // Si la IA dice CLOSE, reseteamos todo
            currentState.status = 'CLOSE';
            currentState.attempts = 0;
            logger.log(`✅ [${chatId}] Sesión finalizada.`);
        }
        
        this.sessionStates.set(chatId, currentState);
    }

    async addMessage(chatId, messageData) {
        if (!this.config) return;

        const now = Date.now();
        const sessionLimitMs = this.config.sessionMinutes * 60 * 1000;
        const session = this.sessionStates.get(chatId) || { status: 'CLOSE', attempts: 0 };

        if (!this.chatStates.has(chatId) || (now - this.chatStates.get(chatId).lastTs > sessionLimitMs)) {
            this.chatStates.set(chatId, { messages: [], lastTs: now });
            this.sessionStates.set(chatId, { status: 'CLOSE', attempts: 0 });
            logger.log(`🧹 Reset por inactividad.`);
        }

        const state = this.chatStates.get(chatId);
        state.messages.push(messageData);
        state.lastTs = now;

        let waitSeconds;

        // Lógica de Tiempos:
        if (session.status === 'WAIT_DATA') {
            if (session.attempts === 1) {
                // Primer intento: 10 segundos (rápido)
                waitSeconds = 10;
                logger.log(`🤫 [${chatId}] Mensaje recibido, esperando 10 segundos para agrupar mensajes...`);

            } else {
                // Segundo intento o más: 20 segundos
                waitSeconds = 20;
                logger.log(`🤫 [${chatId}] Mensaje recibido, esperando  20 segundos para agrupar mensajes...`);
            }
        } else {
            // Modo Normal: Keywords con normalización
            const fullText = this.normalizeText(state.messages.map(m => m.body).join(' '));
            const { count, found } = this.countKeywordMatches(fullText); // Destructuramos
            waitSeconds = this.calculateWaitTime(count);
            // LOG MEJORADO: Mostramos las palabras entre corchetes
            logger.log(`🔍 [${chatId}] Matches: ${count} [${found.join(', ')}] (Esperando ${waitSeconds}s)`);
        }

        if (this.timers.has(chatId)) clearTimeout(this.timers.get(chatId));
        this.timers.set(chatId, setTimeout(() => this.triggerBatch(chatId), waitSeconds * 1000));
    }

    countKeywordMatches(text) {
        let count = 0;
        let found = [];
        const normalizedText = this.normalizeText(text);

        this.config.keywords.forEach(kw => {
            const normalizedKw = this.normalizeText(kw);

            // CASO 1: Comodines (ej: g##, a##)
            // Lógica: FLEXIBLE al final (Permite a02s, s20fe, s22+)
            if (normalizedKw.includes('#')) {
                const pattern = normalizedKw.replace(/#/g, '\\d');
                // \b SOLO al principio. Permite que la palabra siga (ej: s, plus, fe)
                const regex = new RegExp(`\\b${pattern}`, 'gi'); 
                const matches = normalizedText.match(regex);
                if (matches) {
                    count += matches.length;
                    found.push(...matches);
                }
            } 
            // CASO 2: Palabras Exactas (ej: moto, precio)
            // Lógica: ESTRICTA (Evita que "motorola" active "moto")
            else {
                const safeKw = normalizedKw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                
                // \b al PRINCIPIO y al FINAL. La palabra debe estar aislada.
                const regex = new RegExp(`\\b${safeKw}\\b`, 'gi');
                
                const matches = normalizedText.match(regex);
                if (matches) {
                    count += matches.length;
                    found.push(normalizedKw); 
                }
            }
        });
        
        return { count, found };
    }

        calculateWaitTime(matches) {
            if (!this.config || !this.config.tiers || this.config.tiers.length === 0) return 300;
        
            // Buscamos el tier más alto que cumpla con los matches (de mayor a menor)
            const tier = [...this.config.tiers]
                .sort((a, b) => b.minMatches - a.minMatches)
                .find(t => matches >= t.minMatches);

            return tier ? tier.seconds : 600;
        }

triggerBatch(chatId) {
        const state = this.chatStates.get(chatId);
        if (!state || state.messages.length === 0) return;
    const session = this.sessionStates.get(chatId) || { status: 'CLOSE', attempts: 0 };
    const fullText = this.normalizeText(state.messages.map(m => m.body).join(' '));
    const { count, found } = this.countKeywordMatches(fullText); // Adaptado a objeto
    
    // --- LÓGICA DE DESCARTE CONDICIONAL ---
    // Solo descartamos si la sesión está CERRADA. 
    // Si la sesión es WAIT_DATA, ignoramos el filtro de matches y enviamos siempre.
    const minActiveMatches = this.config?.tiers[2]?.minMatches || 3; // Tomará el valor 3 del server automáticamente
    
    if (session.status === 'CLOSE' && count < minActiveMatches) {
        logger.log(`🔇 [${chatId}] Descarte Silencioso (Ruido inicial). Matches: ${count} [${found.join(', ')}].`);
        this.chatStates.delete(chatId);
        this.timers.delete(chatId);
        return;
    }


    if (this.onBatchReady) {
        // Recuperamos el nombre del primer mensaje del lote (ya que es el mismo usuario)
        const firstMsg = state.messages[0];
        const nombreDetectado = firstMsg ? (firstMsg.senderName || 'Cliente') : 'Cliente';

        this.onBatchReady({
            chatId,
            senderName: nombreDetectado, // <--- EL ESLABÓN PERDIDO
            fullText: state.messages.map(m => m.body).join(' '),
            history: [...state.messages],
            isFollowUp: session.status === 'WAIT_DATA',
            attempts: session.attempts
        });
    }


    state.messages = [];
    this.timers.delete(chatId);
}

}

module.exports = new DebounceEngine();