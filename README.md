# bot-client

Cliente Electron que:
- Se conecta al servidor por Socket.io (bidireccional)
- Se conecta a WhatsApp usando whatsapp-web.js con LocalAuth
- Debounce 30s por usuario para unir mensajes fragmentados
- Solo envía al servidor si detecta keywords (precio / pantalla)

## Ejecutar

1) Instalar dependencias:

```bash
cd bot-client
npm install
```

2) Exportar variables (recomendado):

- `BOT_SERVER_URL` (ej: http://localhost:3000)
- `BOT_SOCKET_TOKEN` (igual a `SOCKET_TOKEN` del servidor)

3) Iniciar:

```bash
npm start
```

> Nota: la primera vez vas a ver un string QR en el log/console. Podés pegarlo en un generador de QR o agregar la dependencia `qrcode-terminal` para renderizarlo en consola.
