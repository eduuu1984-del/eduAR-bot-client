const { ipcRenderer } = require('electron');
const QRious = require('qrious');
const uiHud = require('./src/ui/uiHud'); // <--- NUEVO


// --- ESTADO LOCAL ---
let state = {
    whatsapp: 'disconnected', // disconnected | loading | ready
    server: 'offline',
    currentUser: null,
    isPaused: false,
    isHeadless: true,
    processAudio: true // <--- [NUEVO]
};

// --- INITIALIZATION ---


// Inicializar HUD
document.addEventListener('DOMContentLoaded', () => {
     uiHud.init();
});


// Escuchar lista de servidores
ipcRenderer.on('update-server-list', (_, list) => {
    const select = document.getElementById('server-select');
    select.innerHTML = '';
    list.forEach(url => {
        const opt = document.createElement('option');
        opt.value = url;
        opt.innerText = url.replace(/https?:\/\//, ''); 
        select.appendChild(opt);
    });
    if (list.length > 0) select.value = list[0];
});

// Escuchar perfiles guardados
ipcRenderer.on('init-splash', (_, profiles) => {
    const container = document.getElementById('profiles-list');
    container.innerHTML = '';
    
    if (profiles && profiles.length > 0) {
        profiles.forEach(p => {
            const savedPin = localStorage.getItem(`pin_${p.phone}`);
            const card = document.createElement('div');
            card.className = 'profile-card';
            card.innerHTML = `
                <div class="avatar-circle">${p.name ? p.name.substring(0,2).toUpperCase() : 'US'}</div>
                <div style="flex:1;">
                    <div style="font-weight:600; font-size:14px;">${p.name || 'Usuario'}</div>
                    <div style="font-size:12px; color:var(--text-secondary);">${p.phone}</div>
                </div>
                ${savedPin ? '<span class="material-symbols-rounded" style="color:var(--primary); font-size:18px;">lock_open</span>' : ''}
            `;
            card.onclick = () => {
                document.getElementById('input-phone').value = p.phone;
                if (savedPin) {
                    document.getElementById('input-pin').value = savedPin;
                    document.getElementById('chk-remember-pin').checked = true;
                    attemptLogin(); 
                } else {
                    showLogin('manual');
                    document.getElementById('input-pin').focus();
                }
            };
            container.appendChild(card);
        });
        showLogin('saved');
        document.getElementById('back-to-saved').classList.remove('hidden');
    } else {
        showLogin('manual');
        document.getElementById('back-to-saved').classList.add('hidden');
    }
});

// --- UI LOGIC: SPLASH & LOGIN ---

window.toggleServerConfig = () => document.getElementById('server-dropdown').classList.toggle('hidden');

window.showLogin = (mode) => {
    document.getElementById('view-saved-profiles').classList.toggle('hidden', mode !== 'saved');
    document.getElementById('view-manual-login').classList.toggle('hidden', mode !== 'manual');
};

window.attemptLogin = () => {
    const phone = document.getElementById('input-phone').value.trim();
    const pin = document.getElementById('input-pin').value.trim();
    const serverUrl = document.getElementById('server-select').value;
    const remember = document.getElementById('chk-remember-pin').checked;

    if (!phone || !pin || !serverUrl) return alert("Faltan datos de acceso");

    const btn = document.querySelector('#view-manual-login .btn-primary');
    const originalText = btn.innerText;
    btn.innerText = "Conectando...";
    btn.disabled = true;

    if (remember) localStorage.setItem(`pin_${phone}`, pin);
    else localStorage.removeItem(`pin_${phone}`);

    ipcRenderer.send('login-attempt', { phone, pin, serverUrl });

    setTimeout(() => { btn.innerText = originalText; btn.disabled = false; }, 5000);
};

ipcRenderer.on('login-success', (_, user) => {
    state.currentUser = user;
    const splash = document.getElementById('splash-screen');
    splash.style.opacity = '0';
    setTimeout(() => {
        splash.classList.add('hidden');
        document.getElementById('app-interface').style.display = 'flex';
        setTimeout(() => document.getElementById('app-interface').style.opacity = '1', 50);
        // Pedir historial al entrar
        ipcRenderer.send('get-history');
    }, 500);

    document.getElementById('header-user-phone').innerText = user.phone;
    document.getElementById('settings-url').innerText = user.serverUrl || document.getElementById('server-select').value;

    // Pedir estado del micrófono
    ipcRenderer.send('get-config-status');

});





ipcRenderer.on('login-error', (_, msg) => {
    alert(`Error: ${msg}`);
    document.querySelector('#view-manual-login .btn-primary').innerText = "Ingresar";
    document.querySelector('#view-manual-login .btn-primary').disabled = false;
});

window.appLogout = () => {
    if(confirm('¿Cerrar sesión?')) ipcRenderer.send('logout-request');
};


// --- UI LOGIC: DASHBOARD & SIDEBAR ---

window.switchTab = (tab) => {
    // 1. Reset Nav Active States
    document.getElementById('card-wa-control').classList.remove('active');
    document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
    
    // 2. Hide All Contents
    ['tab-whatsapp', 'tab-logs', 'tab-settings'].forEach(id => {
        document.getElementById(id).classList.add('hidden');
    });

    // 3. Activate Selection
    if (tab === 'whatsapp') {
        document.getElementById('card-wa-control').classList.add('active');
        document.getElementById('tab-whatsapp').classList.remove('hidden');
        document.getElementById('header-title').innerText = "Monitor de Chat";
        uiHud.setVisible(true);
        scrollToBottom();
    } else if (tab === 'logs') {
        document.getElementById('nav-logs').classList.add('active');
        document.getElementById('tab-logs').classList.remove('hidden');
        document.getElementById('header-title').innerText = "Registros del Sistema";
        uiHud.setVisible(false);
    } else if (tab === 'settings') {
        document.getElementById('nav-settings').classList.add('active');
        document.getElementById('tab-settings').classList.remove('hidden');
        document.getElementById('header-title').innerText = "Ajustes";
        uiHud.setVisible(false);
    }
};

// --- LOGICA DE CONTROL WHATSAPP ---

// 1. POWER (Iniciar/Detener)
window.toggleWhatsApp = (e) => {
    if(e) e.stopPropagation(); // Evitar cambiar de tab al clickear el botón
    
    const btn = document.getElementById('btn-power');
    
    if (state.whatsapp === 'disconnected') {
        // INICIAR
        ipcRenderer.send('init-wa', state.isHeadless);
        btn.innerHTML = '<span class="material-symbols-rounded">hourglass_empty</span>'; // Loading
    } else {
        // DETENER
        if(confirm('¿Detener motor?')) {
            ipcRenderer.send('stop-wa-only');
        }
    }
};

// 2. PAUSA
window.togglePause = (e) => {
    if(e) e.stopPropagation();
    state.isPaused = !state.isPaused;
    ipcRenderer.send('toggle-pause'); // Enviar al main si hay lógica allá
    
    const btn = document.getElementById('btn-pause');
    if(state.isPaused) {
        btn.classList.add('pause-active');
        btn.title = "Reanudar";
    } else {
        btn.classList.remove('pause-active');
        btn.title = "Pausar Bot";
    }
};

// 3. HEADLESS (Visibilidad)
window.toggleHeadless = (e) => {
    if(e) e.stopPropagation();
    state.isHeadless = !state.isHeadless;
    
    const btn = document.getElementById('btn-headless');
    const icon = btn.querySelector('span');
    
    if(state.isHeadless) {
        btn.classList.add('active-state');
        icon.innerText = 'visibility_off';
    } else {
        btn.classList.remove('active-state');
        icon.innerText = 'visibility';
    }
    // Nota: Esto solo afecta al próximo inicio, salvo que añadamos hot-swap en Main
    appendLog(`Modo visual cambiado a: ${state.isHeadless ? 'Oculto' : 'Visible'} (Aplica al reiniciar motor)`);
};

window.hardReset = () => {
    if(confirm('Resetear toda la sesión?')) ipcRenderer.send('hard-reset');
};




// 4. AUDIO TOGGLE (Micrófono)
window.toggleAudioProcess = (e) => {
    if(e) e.stopPropagation();
    
    // Invertimos estado local
    state.processAudio = !state.processAudio;
    
    // Actualizamos Visuales
    updateAudioButtonVisuals();

    // Avisamos al Main Process
    ipcRenderer.send('toggle-audio', state.processAudio);
};

// Helper Visual
function updateAudioButtonVisuals() {
    const btn = document.getElementById('btn-audio-toggle');
    if (!btn) return; // Por seguridad
    
    const icon = btn.querySelector('span');

    if (state.processAudio) {
        // ACTIVO (Verde)
        btn.classList.add('active-state');
        btn.classList.remove('danger-state');
        icon.innerText = 'mic';
        btn.title = "Desactivar procesamiento de audio";
    } else {
        // INACTIVO (Rojo)
        btn.classList.remove('active-state');
        btn.classList.add('danger-state');
        icon.innerText = 'mic_off';
        btn.title = "Activar procesamiento de audio";
    }
}

// Escuchar sincronización desde Main (Al inicio o cambio externo)
ipcRenderer.on('audio-state-sync', (_, value) => {
    state.processAudio = value;
    updateAudioButtonVisuals();
});





// --- GESTIÓN DE ESTADOS Y CHAT ---

ipcRenderer.on('state-update', (_, newState) => {
    // Actualizar estado interno
    state.whatsapp = newState.whatsapp;
    state.server = newState.server;

    // UI Elements
    const powerBtn = document.getElementById('btn-power');
    const sideDot = document.getElementById('sidebar-status-dot');
    const waHeaderDot = document.getElementById('status-wa-dot');
    const waHeaderText = document.getElementById('status-wa-text');
    const chatFeed = document.getElementById('chat-scroll-area');
    const placeholder = document.getElementById('wa-placeholder');
    const qrContainer = document.getElementById('qr-container');

    // 1. Manejo Visual de Estado WhatsApp
    if (state.whatsapp === 'ready') {
        // ONLINE
        powerBtn.className = 'mini-btn danger-state';
        powerBtn.innerHTML = '<span class="material-symbols-rounded">power_settings_new</span>';
        sideDot.className = 'dot online';
        waHeaderDot.className = 'dot online';
        waHeaderText.innerText = "Online";
        
        // Mostrar Chat, Ocultar Placeholder
        placeholder.classList.add('hidden');
        chatFeed.classList.remove('hidden');
        
    } else if (state.whatsapp === 'loading') {
        // CARGANDO
        sideDot.className = 'dot connecting';
        waHeaderDot.className = 'dot connecting';
        waHeaderText.innerText = "Cargando...";
        
        // Mostrar Placeholder (sin QR aun)
        chatFeed.classList.add('hidden');
        placeholder.classList.remove('hidden');
        qrContainer.classList.add('hidden');

    } else {
        // OFFLINE
        powerBtn.className = 'mini-btn'; // Default style
        powerBtn.innerHTML = '<span class="material-symbols-rounded">power_settings_new</span>';
        sideDot.className = 'dot offline';
        waHeaderDot.className = 'dot offline';
        waHeaderText.innerText = "Disconnected";
        
        // Mostrar Placeholder (sin QR)
        chatFeed.classList.add('hidden');
        placeholder.classList.remove('hidden');
        qrContainer.classList.add('hidden');
    }

    // 2. Server Status
    const svDot = document.getElementById('status-server-dot');
    const svText = document.getElementById('status-server-text');
    svDot.className = state.server === 'online' ? 'dot online' : 'dot offline';
    svText.innerText = state.server === 'online' ? 'Conectado' : 'Offline';
});

// QR Handler
ipcRenderer.on('wa-qr', (_, qrCode) => {
    const qrContainer = document.getElementById('qr-container');
    const placeholder = document.getElementById('wa-placeholder');
    const chatFeed = document.getElementById('chat-scroll-area');

    // Aseguramos que se vea el placeholder y el container del QR
    chatFeed.classList.add('hidden');
    placeholder.classList.remove('hidden');
    qrContainer.classList.remove('hidden');

    if(window.QRious) {
        new QRious({
            element: document.getElementById('qr-canvas'),
            value: qrCode,
            size: 200,
            level: 'H'
        });
    }
    appendLog("QR Actualizado. Esperando escaneo...");
});

// --- LOGICA DE RENDERIZADO DE CHAT ---

// A. HISTORIAL (Sin animación)
ipcRenderer.on('history_update', (_, interactions) => {
    const container = document.getElementById('chat-scroll-area');
    container.innerHTML = ''; 
    if (interactions && Array.isArray(interactions)) {
        // animate = false
        interactions.forEach(data => processInteraction(data, container, false)); 
        scrollToBottom();
        appendLog(`Historial cargado: ${interactions.length} interacciones.`);
    }
});

// B. TIEMPO REAL (Con animación)
ipcRenderer.on('dashboard_update', (_, data) => {
    const container = document.getElementById('chat-scroll-area');
    // animate = true
    processInteraction(data, container, true); 
    scrollToBottom();
});

// C. PROCESADOR CENTRAL
function processInteraction(data, container, animate = false) { // <--- Nuevo param default false
    if (!container) container = document.getElementById('chat-scroll-area');

    // Nota: Firebase usa 'mensaje_usuario', Socket usa 'input_usuario'. Usamos OR (||) para soportar ambos.
    
    // 1. Burbuja Usuario
    const userText = data.mensaje_usuario || data.input_usuario;
    if (userText) {
        appendBubble({
            text: userText,
            sender: data.cliente?.nombre || data.cliente_nombre || 'Cliente',
            esBot: false,
            timestamp: data.timestamp
        }, container, animate); // <--- Pasar animate
    }

    // 2. Burbuja Bot
    const botText = data.respuesta_bot || data.output_bot;
    if (botText) {
        appendBubble({
            text: botText,
            sender: 'eduAR Bot',
            esBot: true,
            timestamp: data.timestamp + 500,
            meta: data.cerebro || data.meta
        }, container, animate); // <--- Pasar animate

    } else if (data.estado === 'SILENCIADO' || (data.meta && data.meta.intencion)) {
        // CASO B: Silencio Inteligente (Bot procesó pero decidió callar)
        // Mostramos una burbuja "fantasma" para que sepas qué pasó
        appendBubble({
            text: `<span style="opacity:0.6; font-style:italic; font-size:13px;">(Silencio Inteligente - Ver metadata)</span>`,
            sender: 'System',
            esBot: true,
            timestamp: data.timestamp + 500,
            meta: { ...(data.cerebro || data.meta), intencion: 'SILENCIO' } 
        }, container);
    }
}

// D. FUNCIÓN VISUAL
function appendBubble(config, container, animate = false) {
    const row = document.createElement('div');
    // Agregamos la clase msg-anim-enter SOLO si animate es true
    row.className = `msg-row ${config.esBot ? 'bot' : 'user'} ${animate ? 'msg-anim-enter' : ''}`;

    let metaHtml = '';
    if (config.esBot && config.meta) {
        const brainId = config.meta.id || config.meta.brain_id || '1';
        const latencia = config.meta.latencia_ms || config.meta.latencia || 0;
        const intencion = config.meta.intencion || 'N/A';

        metaHtml = `
            <div class="bubble-footer">
                <div class="meta-tag"><span class="material-symbols-rounded" style="font-size:12px;">psychology</span> ${brainId}</div>
                <div class="meta-tag"><span class="material-symbols-rounded" style="font-size:12px;">bolt</span> ${latencia}ms</div>
                <div class="meta-tag"><span class="material-symbols-rounded" style="font-size:12px;">ads_click</span> ${intencion}</div>
            </div>
        `;
    }

    const time = new Date(config.timestamp).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
    const safeText = (config.text || '').replace(/\n/g, '<br>');

    row.innerHTML = `
        <div class="bubble ${config.esBot ? 'bot' : 'user'}">
            <span class="bubble-sender">${config.sender}</span>
            <div>${safeText}</div>
            ${metaHtml}
            <span class="bubble-time">${time}</span>
        </div>
    `;

    container.appendChild(row);
}



function scrollToBottom() {
    const el = document.getElementById('chat-scroll-area');
    if(el) el.scrollTop = el.scrollHeight;
}

// --- LOGS & ALERTS ---

ipcRenderer.on('log', (_, msg) => appendLog(msg));

function appendLog(msg) {
    // 1. SIEMPRE agregar al log técnico (Tab Logs)
    const panel = document.getElementById('tab-logs');
    const div = document.createElement('div');
    div.className = 'log-entry';
    const time = new Date().toLocaleTimeString();
    div.innerHTML = `<span class="log-time">[${time}]</span> ${msg}`;
    panel.appendChild(div);

    if (!panel.classList.contains('hidden')) {
        panel.scrollTop = panel.scrollHeight;
    }

    // 2. PROCESAR EN HUD (Log Dinámico)
    // Solo si estamos en la pestaña de WhatsApp
    if (!document.getElementById('tab-whatsapp').classList.contains('hidden')) {
        uiHud.processLog(msg);
    }
}

ipcRenderer.on('security-alert', () => {
    document.getElementById('security-overlay').classList.remove('hidden');
});


// --- INTERCEPTOR DE PANTALLA DE APAGADO (GRACEFUL SHUTDOWN) ---
ipcRenderer.on('show-shutdown-screen', (_, message) => {
    // 1. Creamos un overlay oscuro que cubra toda la pantalla
    const overlay = document.createElement('div');
    overlay.id = 'shutdown-overlay';
    overlay.style.position = 'fixed';
    overlay.style.top = '0';
    overlay.style.left = '0';
    overlay.style.width = '100vw';
    overlay.style.height = '100vh';
    overlay.style.backgroundColor = 'rgba(15, 23, 42, 0.95)'; // Tono oscuro moderno
    overlay.style.color = '#ffffff';
    overlay.style.display = 'flex';
    overlay.style.flexDirection = 'column';
    overlay.style.justifyContent = 'center';
    overlay.style.alignItems = 'center';
    overlay.style.zIndex = '999999'; // Por encima de toda la UI
    overlay.style.fontFamily = 'system-ui, -apple-system, sans-serif';
    overlay.style.backdropFilter = 'blur(5px)'; // Efecto cristal

    // 2. Agregamos el spinner y los textos
    overlay.innerHTML = `
        <style>
            @keyframes spin-shutdown { 100% { transform: rotate(360deg); } }
            .shutdown-spinner {
                width: 48px; height: 48px;
                border: 4px solid rgba(255,255,255,0.1);
                border-top-color: #10b981; /* Verde esmeralda */
                border-radius: 50%;
                animation: spin-shutdown 1s linear infinite;
                margin-bottom: 24px;
            }
        </style>
        <div class="shutdown-spinner"></div>
        <h2 style="margin: 0; font-size: 24px; font-weight: 600; letter-spacing: 0.5px;">Cerrando Sistema</h2>
        <p id="shutdown-status-text" style="color: #94a3b8; margin-top: 12px; font-size: 15px;">${message}</p>
    `;

    document.body.appendChild(overlay);

    // 3. Escuchamos los logs en vivo para actualizar el texto del spinner
    ipcRenderer.on('log', (e, logMsg) => {
        const statusText = document.getElementById('shutdown-status-text');
        // Solo actualizamos si el log tiene los emojis de limpieza o detención que definimos en whatsappService
        if (statusText && (logMsg.includes('🧹') || logMsg.includes('🛑') || logMsg.includes('⏳') || logMsg.includes('✨'))) {
            statusText.innerText = logMsg;
        }
    });
});




// --- LÓGICA DE AUTO-UPDATER (UI) ---

ipcRenderer.on('updater-status', (_, data) => {
    const container = document.getElementById('updater-container');
    const msgEl = document.getElementById('updater-message');
    const iconEl = document.getElementById('updater-icon');
    const btnRestart = document.getElementById('btn-restart-update');

    if (!container) return;

    if (data.status === 'checking') {
        // Silencioso, no lo mostramos a menos que encuentre algo
    } else if (data.status === 'available') {
        container.classList.remove('hidden');
        msgEl.innerText = 'Preparando descarga...';
        msgEl.style.color = 'var(--text-secondary)';
        iconEl.innerText = 'download';
        iconEl.style.color = 'var(--text-secondary)';
        iconEl.style.animation = 'pulse 1s infinite';
    } else if (data.status === 'downloaded') {
        container.classList.remove('hidden');
        msgEl.innerText = 'Instalación al salir';
        msgEl.style.color = 'var(--success)';
        iconEl.innerText = 'check_circle';
        iconEl.style.color = 'var(--success)';
        iconEl.style.animation = 'none';
        btnRestart.classList.remove('hidden'); // Mostrar botón por si el usuario está impaciente
    } else if (data.status === 'error' || data.status === 'not-available') {
        // Si no hay versión o falla, ocultamos para no molestar
        container.classList.add('hidden');
        btnRestart.classList.add('hidden');
    }
});

ipcRenderer.on('updater-progress', (_, progressObj) => {
    const msgEl = document.getElementById('updater-message');
    if (msgEl) {
        const percent = Math.round(progressObj.percent || 0);
        msgEl.innerText = `Descargando... ${percent}%`;
    }
});

window.installUpdateNow = () => {
    if (confirm('¿Reiniciar WhaIA Copilot ahora para aplicar la actualización?')) {
        const btn = document.getElementById('btn-restart-update');
        btn.innerText = 'Cerrando motores...';
        btn.disabled = true;
        ipcRenderer.send('install-update'); // Llama al método seguro en main.js
    }
};

