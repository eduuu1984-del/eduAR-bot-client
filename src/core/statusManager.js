const { ipcMain } = require('electron');
const EventEmitter = require('events');

class StatusManager extends EventEmitter { // <--- AHORA EXTIENDE EVENTEMITTER
    constructor() {
        super();
        this.mainWindow = null;
        
        // Estado Global
        this.state = {
            network: 'online',
            whatsapp: 'disconnected',
            server: 'offline',
            botPaused: false, // <--- NUEVO: Por defecto no está pausado
            user: null
        };
    }

    init(win) {
        this.mainWindow = win;
        console.log("[StatusManager] Inicializado.");
        this.emitState(); 
    }

    // --- SETTERS ---

    setNetwork(status) {
        if (this.state.network === status) return; 
        
        this.state.network = status;
        this.log(`📡 Red detectada: ${status.toUpperCase()}`);
        
        if (status === 'offline') {
            this.setServer('offline'); 
        }

        this.emitState();
        this.emit('network-change', status); // <--- NUEVO: Avisamos al sistema
    }

    setWhatsApp(status) {
        if (this.state.whatsapp === status) return;
        this.state.whatsapp = status;
        this.log(`🟢 Estado WhatsApp: ${status}`);
        this.emitState();
        this.emit('whatsapp-change', status);
    }

    setServer(status) {
        if (this.state.server === status) return;
        this.state.server = status;
        this.log(`🔌 Estado Servidor: ${status}`);
        this.emitState();
    }


    setBotPaused(isPaused) {
        this.state.botPaused = isPaused;
        this.log(isPaused ? "⏸️ SISTEMA PAUSADO (Standby)" : "▶️ SISTEMA REANUDADO");
        this.emitState(); // Avisar a la UI para que cambie el botón
    }


    setUser(userProfile) {
        this.state.user = userProfile;
        this.emitState();
    }

    // --- DIFUSIÓN ---

    emitState() {
        if (this.mainWindow && !this.mainWindow.isDestroyed()) {
            this.mainWindow.webContents.send('state-update', this.state);
        }
    }

    send(channel, data) {
        if (this.mainWindow && !this.mainWindow.isDestroyed()) {
            this.mainWindow.webContents.send(channel, data);
        }
    }

    log(msg) {
        if (this.mainWindow && !this.mainWindow.isDestroyed()) {
            this.mainWindow.webContents.send('log', msg);
        }
        console.log(`[Manager] ${msg}`);
    }
}

module.exports = new StatusManager();