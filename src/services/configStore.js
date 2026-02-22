const fs = require('fs');
const path = require('path');
const { app } = require('electron');

class ConfigStore {
    constructor() {
        this.configPath = path.join(app.getPath('userData'), 'eduar_config_v2.json');
        
        this.defaults = {
            serverPool: [],
            lastUsedUrl: '',
            processAudio: true, // <--- [NUEVO] Por defecto activado
            currentUser: null, // { phone: '...', sessionToken: '...', ... }
            savedProfiles: []
        };

        this.data = this.load();
    }

    load() {
        try {
            if (fs.existsSync(this.configPath)) {
                const fileData = fs.readFileSync(this.configPath, 'utf-8');
                return { ...this.defaults, ...JSON.parse(fileData) };
            }
        } catch (error) {
            console.error("❌ Error cargando configuración:", error);
        }
        return this.defaults;
    }

    save(newData = {}) {
        try {
            this.data = { ...this.data, ...newData };
            fs.writeFileSync(this.configPath, JSON.stringify(this.data, null, 2));
            return true;
        } catch (error) {
            console.error("❌ Error guardando configuración:", error);
            return false;
        }
    }

    // --- GETTERS ---
    get savedProfiles() { return this.data.savedProfiles || []; }
    get currentUser() { return this.data.currentUser; }
    get serverPool() { return this.data.serverPool; }
    
    // IMPORTANTE: Esto lo usa socketService.js para autenticarse
    get sessionToken() { 
        return this.data.currentUser?.sessionToken; 
    }
    get lastUrl() { return this.data.lastUsedUrl; }

    // Getter para API Key (Consistencia)
    get openAiKey() { return this.data.openAiKey; }

    // --- MÉTODOS ---

    // --- NUEVO: Getter para recuperar el PIN (Decodifica Base64) ---
    get userPin() {
        const p = this.data.currentUser?.pin;
        return p ? Buffer.from(p, 'base64').toString('utf-8') : null;
    }

    // [MODIFICADO] Ahora acepta y guarda el PIN
    loginUser(phone, pin, status = 'active', name = 'Usuario') {
        const existing = this.data.savedProfiles?.find(p => p.phone === phone);
        
        // Guardamos el PIN ofuscado (Base64) para evitar ojos curiosos
        const safePin = pin ? Buffer.from(pin).toString('base64') : null;

        const profile = { 
            phone, 
            status, 
            name, 
            pin: safePin, // <--- AQUÍ GUARDAMOS LA LLAVE
            lastLogin: Date.now(),
            sessionToken: existing?.sessionToken || null 
        };
        
        this.updateProfileInList(profile);
        this.save({ currentUser: profile });
        return profile;
    }



    // Getter
    get processAudio() { return this.data.processAudio ?? true; }

    // Setter
    setProcessAudio(value) {
        this.save({ processAudio: value });
    }



    // GESTIÓN DE SESIÓN MEJORADA (Ahora guarda el PIN de forma segura)
    setSession(token, phone, name = 'Usuario', pin = null) {
        // Ofuscamos el PIN en Base64 si existe para evitar texto plano
        const safePin = pin ? Buffer.from(pin).toString('base64') : null;

        const profile = { 
            phone, 
            name, 
            sessionToken: token,
            pin: safePin, // <--- AQUÍ GUARDAMOS LA LLAVE
            lastLogin: Date.now() 
        };

        // Guardamos como usuario actual
        this.save({ currentUser: profile });
        
        // Actualizamos la lista de cuentas guardadas (Historial)
        this.updateProfileInList(profile);
    }




    /**
     * Cambia la URL del servidor activo
     */
    setServerUrl(url) {
        this.save({ lastUsedUrl: url });
    }



    updateProfileInList(profile) {
        let profiles = this.data.savedProfiles || [];
        const index = profiles.findIndex(p => p.phone === profile.phone);
        if (index >= 0) {
            profiles[index] = profile;
        } else {
            profiles.push(profile);
        }
        this.save({ savedProfiles: profiles });
    }

    removeProfile(phone) {
        let profiles = this.data.savedProfiles || [];
        const newProfiles = profiles.filter(p => p.phone !== phone);
        this.save({ savedProfiles: newProfiles });
        return newProfiles;
    }

    logout() {
        this.save({ currentUser: null });
    }

    updateServerPool(newList) {
        return this.save({ serverPool: newList });
    }
}

module.exports = new ConfigStore();