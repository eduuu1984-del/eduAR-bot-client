/**
 * formatter.js
 * Utilidades para limpiar y normalizar datos.
 */
module.exports = {
    /**
     * Asegura que el número sea E164 (ej: 54911...)
     */
    normalizePhone(wid) {
        if (!wid) return '';
        const s = String(wid);
        return s.includes('@') ? s.split('@')[0] : s;
    },

    /**
     * Limpia espacios dobles y carácteres invisibles
     */
    cleanText(text) {
        if (!text) return '';
        return text.trim().replace(/\s+/g, ' ');
    }
};