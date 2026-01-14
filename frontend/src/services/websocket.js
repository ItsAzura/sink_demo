/**
 * WebSocket Service
 * Handles real-time communication with backend for incoming call notifications
 */

// WebSocket connection
let ws = null;
let reconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_DELAY = 3000;

// Callbacks
let callbacks = {
    onConnect: null,
    onDisconnect: null,
    onIncomingCall: null,
    onCallAccepted: null,
    onCallDeclined: null,
    onCallEnded: null,
    onCallTimeout: null,
    onConferenceReady: null,
    onError: null
};

/**
 * Set WebSocket callbacks
 */
export function setWebSocketCallbacks(cb) {
    callbacks = { ...callbacks, ...cb };
}

/**
 * Connect to WebSocket server
 */
export function connectWebSocket() {
    const wsUrl = import.meta.env.VITE_WS_URL || 'ws://localhost:3001';
    
    console.log('[WebSocket] Connecting to:', wsUrl);
    
    try {
        ws = new WebSocket(wsUrl);
        
        ws.onopen = () => {
            console.log('[WebSocket] Connected');
            reconnectAttempts = 0;
            if (callbacks.onConnect) {
                callbacks.onConnect();
            }
        };
        
        ws.onclose = () => {
            console.log('[WebSocket] Disconnected');
            if (callbacks.onDisconnect) {
                callbacks.onDisconnect();
            }
            
            // Attempt to reconnect
            if (reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
                reconnectAttempts++;
                console.log(`[WebSocket] Reconnecting in ${RECONNECT_DELAY}ms (attempt ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})`);
                setTimeout(connectWebSocket, RECONNECT_DELAY);
            }
        };
        
        ws.onerror = (error) => {
            console.error('[WebSocket] Error:', error);
            if (callbacks.onError) {
                callbacks.onError(error);
            }
        };
        
        ws.onmessage = (event) => {
            try {
                const message = JSON.parse(event.data);
                console.log('[WebSocket] Received:', message);
                handleMessage(message);
            } catch (error) {
                console.error('[WebSocket] Failed to parse message:', error);
            }
        };
    } catch (error) {
        console.error('[WebSocket] Connection error:', error);
    }
}

/**
 * Handle incoming WebSocket messages
 */
function handleMessage(message) {
    switch (message.type) {
        case 'connected':
            console.log('[WebSocket] Server says:', message.message);
            break;
            
        case 'incoming_call':
            console.log('[WebSocket] Incoming call:', message.data);
            if (callbacks.onIncomingCall) {
                callbacks.onIncomingCall(message.data);
            }
            break;
            
        case 'call_accepted':
            console.log('[WebSocket] Call accepted:', message.data);
            if (callbacks.onCallAccepted) {
                callbacks.onCallAccepted(message.data);
            }
            break;
            
        case 'call_declined':
            console.log('[WebSocket] Call declined:', message.data);
            if (callbacks.onCallDeclined) {
                callbacks.onCallDeclined(message.data);
            }
            break;
            
        case 'call_ended':
            console.log('[WebSocket] Call ended:', message.data);
            if (callbacks.onCallEnded) {
                callbacks.onCallEnded(message.data);
            }
            break;
            
        case 'call_timeout':
            console.log('[WebSocket] Call timeout:', message.data);
            if (callbacks.onCallTimeout) {
                callbacks.onCallTimeout(message.data);
            }
            break;
            
        case 'conference_ready':
            console.log('[WebSocket] Conference ready:', message.data);
            if (callbacks.onConferenceReady) {
                callbacks.onConferenceReady(message.data);
            }
            break;
            
        default:
            console.log('[WebSocket] Unknown message type:', message.type);
    }
}

/**
 * Disconnect WebSocket
 */
export function disconnectWebSocket() {
    if (ws) {
        reconnectAttempts = MAX_RECONNECT_ATTEMPTS; // Prevent reconnection
        ws.close();
        ws = null;
    }
}

/**
 * Check if WebSocket is connected
 */
export function isWebSocketConnected() {
    return ws && ws.readyState === WebSocket.OPEN;
}

/**
 * Send message through WebSocket
 */
export function sendWebSocketMessage(message) {
    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(message));
    } else {
        console.warn('[WebSocket] Cannot send message, not connected');
    }
}
