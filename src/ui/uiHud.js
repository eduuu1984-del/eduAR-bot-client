/**
 * uiHud.js - Gestor de Logs Dinámicos (Head-Up Display)
 * Filtra logs técnicos y muestra mensajes amigables con animaciones.
 */

class UIHud {
    constructor() {
        this.container = null;
        this.indicator = null;
        this.logList = null;
        this.activeTimer = null;
        this.messages = []; // Cola visual
    }

    init() {
        this.container = document.getElementById('hud-overlay');
        this.indicator = document.getElementById('hud-indicator');
        this.logList = document.getElementById('hud-logs-container');
    }

    /**
     * Activa o desactiva la visibilidad general del HUD 
     * (Usado al cambiar de pestañas en el sidebar)
     */
    setVisible(visible) {
        if (!this.container) return;
        if (visible) this.container.classList.remove('hidden');
        else this.container.classList.add('hidden');
    }

    /**
     * Procesa un mensaje de log entrante
     */
    processLog(rawText) {
        if (!this.container) return;

        // 1. TRADUCCIÓN / CAMUFLAJE
        // Si retorna null, el mensaje es ignorado (demasiado técnico)
        const friendlyText = this.maskLog(rawText);
        
        if (friendlyText) {
            this.addVisualLine(friendlyText);
            this.triggerHeartbeat();
        }
    }

    /**
     * DICCIONARIO DE TRADUCCIÓN
     * Convierte logs de sistema en mensajes de UX
     */
    maskLog(text) {
        const t = text.toLowerCase();

        // --- FILTROS DE SILENCIO (Ignorar completamente) ---
        if (t.includes('latencia')) return null;
        if (t.includes('tokens')) return null;
        if (t.includes('socket')) return null;
        if (t.includes('dashboard_update')) return null;

        // --- TRADUCCIONES AMIGABLES ---
        
        // Match Debounce (Agrupación)
        if (t.includes('debounce') || t.includes('matches:')) {
            // Extraer cantidad si es posible
            const match = text.match(/Matches:\s*(\d+)/);
            const count = match ? match[1] : '';
            return count 
                ? `🔎 Analizando contexto (${count} coincidencias)...`
                : `🔎 Analizando contexto...`;
        }

        // Match Audio
        if (t.includes('transcrito') || t.includes('audio')) {
            return `🎙️ Procesando nota de voz...`;
        }

        // Match Cerebro / IA
        if (t.includes('cerebro') || t.includes('brain') || t.includes('openai')) {
            return `🧠 Consultando Inteligencia Artificial...`;
        }

        // Match Envio
        if (t.includes('respuesta enviada') || t.includes('salida')) {
            return `✅ Respuesta enviada`;
        }

        // Match Espera
        if (t.includes('esperando') || t.includes('timer')) {
            return `⏳ Esperando más mensajes...`;
        }

        // Default: Si no es técnico, mostramos una versión limpia
        // (Opcional: Retornar null aquí si quieres ser MUY estricto y solo mostrar lo de arriba)
        return text.length < 60 ? text : null; 
    }

    /**
     * Renderiza la línea visualmente
     */
    addVisualLine(text) {
        // Crear elemento
        const div = document.createElement('div');
        div.className = 'hud-line';
        div.innerHTML = text; // Permitimos HTML simple (iconos)

        // Agregar al DOM
        this.logList.appendChild(div);

        // MANTENER SOLO 2 LÍNEAS
        // Si hay más de 2 hijos, borramos el más viejo con animación
        while (this.logList.children.length > 2) {
            const old = this.logList.children[0];
            old.classList.add('fade-out'); // Trigger salida CSS
            // Esperar animación y remover del DOM
            setTimeout(() => { if(old.parentNode) old.remove(); }, 450); 
            // Truco: lo removemos del array visual lógico inmediatamente para el loop, 
            // pero visualmente tarda 450ms
            if (this.logList.children.length > 2) this.logList.children[0].remove(); // Force remove if piling up fast
        }

        // AUTO-ELIMINAR ESTA LÍNEA DESPUÉS DE 15 SEGUNDOS
        setTimeout(() => {
            if (div.parentNode) {
                div.classList.add('fade-out');
                // Esperamos un poco más para que se note el efecto blur antes de borrar del DOM
                setTimeout(() => { if(div.parentNode) div.remove(); }, 700);
            }
        }, 15000); // <--- TIEMPO AUMENTADO A 15s
    }

    /**
     * Activa el "Latido" del sistema
     */
    triggerHeartbeat() {
        if (this.activeTimer) clearTimeout(this.activeTimer);
        
        this.indicator.classList.add('active');

        // Se apaga a los 3 segundos de inactividad
        this.activeTimer = setTimeout(() => {
            this.indicator.classList.remove('active');
        }, 3000);
    }
}

module.exports = new UIHud();