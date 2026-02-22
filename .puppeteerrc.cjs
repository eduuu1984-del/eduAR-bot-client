const { join } = require('path');

/**
 * @type {import("puppeteer").Configuration}
 */
module.exports = {
  // Cambiamos '.cache' por 'puppeteer-bin' (sin punto)
  cacheDirectory: join(__dirname, 'puppeteer-bin'),
};