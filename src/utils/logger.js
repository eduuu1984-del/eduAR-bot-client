/**
 * logger.js
 * Centraliza los logs para mostrarlos en la UI de Electron
 * y en la terminal de desarrollo.
 */
class Logger {
    constructor() {
        this.mainWindow = null;
    }

    init(win) {
        this.mainWindow = win;
    }

    log(message, type = 'info') {
        const timestamp = new Date().toLocaleTimeString();
        const formattedMsg = `[${timestamp}] ${message}`;

        // 1. Imprimir en consola de Node
        console.log(formattedMsg);

        // 2. Enviar a la ventana de Electron si está lista
        if (this.mainWindow && !this.mainWindow.isDestroyed()) {
            this.mainWindow.webContents.send('log', formattedMsg);
        }
    }

    error(message) {
        this.log(`❌ ERROR: ${message}`, 'error');
    }
}

module.exports = new Logger();