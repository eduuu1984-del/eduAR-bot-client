const configStore = require('./configStore');
const statusManager = require('../core/statusManager');

/**
 * networkManager.js - Monitor de Conectividad y Gestión de Pools
 * Combina monitoreo activo (Ping) con recuperación de configuración (Firebase).
 */
class NetworkManager {
    constructor() {
        this.checkInterval = null;
        this.isChecking = false;
        this.failedPings = 0;
    }

    // --- SECCIÓN 1: MONITOR DE RED (NUEVO) ---

    startMonitoring() {
        statusManager.log("🛡️ Monitor de Red iniciado.");
        this.checkConnectivity(); // Chequeo inmediato
        
        // Loop cada 10 segundos
        this.checkInterval = setInterval(() => {
            this.checkConnectivity();
        }, 10000);
    }

    stopMonitoring() {
        if (this.checkInterval) clearInterval(this.checkInterval);
    }

    async checkConnectivity() {
        if (this.isChecking) return;
        this.isChecking = true;

        const isOnline = await this.pingPublicDNS();

        if (isOnline) {
            this.failedPings = 0;
            statusManager.setNetwork('online');
        } else {
            this.failedPings++;
            // Tolerancia: Solo marcamos offline si fallan 2 pings seguidos
            if (this.failedPings >= 2) {
                statusManager.setNetwork('offline');
            }
        }

        this.isChecking = false;
    }

    async pingPublicDNS() {
        try {
            const controller = new AbortController();
            // Aumentamos un poco el timeout a 5s para conexiones lentas
            const timeoutId = setTimeout(() => controller.abort(), 5000); 

            // Usamos google.com que es más estable para check de conectividad HTTP
            await fetch('https://www.google.com', { 
                method: 'HEAD', 
                signal: controller.signal
            });
            
            clearTimeout(timeoutId);
            return true;
        } catch (error) {
            return false;
        }
    }

    // --- SECCIÓN 2: GESTIÓN DE SERVIDORES (RESTAURADO) ---

    async getServerPool() {
        try {
            // Intentamos cargar Firebase dinámicamente para no romper si falla la config
            const { db } = require('../config/firebase');
            const { doc, getDoc } = require('firebase/firestore');
            
            const docRef = doc(db, 'systemConfig', 'connectionPool');
            const docSnap = await getDoc(docRef);

            let pool = [];
            if (docSnap.exists()) {
                const data = docSnap.data();
                pool = data.serverList || [];
            }

            // Lógica de Prioridad: Ponemos el último usado al principio
            const lastUrl = configStore.lastUrl;
            if (lastUrl) {
                pool = [lastUrl, ...pool.filter(url => url !== lastUrl)];
            }

            // Si no hay nada, devolvemos al menos el último usado o vacío
            return pool.length > 0 ? pool : (lastUrl ? [lastUrl] : []);

        } catch (e) {
            statusManager.log(`⚠️ Error leyendo pool de servidores: ${e.message}`);
            // Fallback: Si falla Firebase, usamos la caché local
            const last = configStore.lastUrl;
            return last ? [last] : [];
        }
    }
    
    // Método auxiliar para buscar servidor (usado por socketService si se requiere)
    async findBestServer() {
        const pool = await this.getServerPool();
        return pool.length > 0 ? pool[0] : null;
    }
}

module.exports = new NetworkManager();