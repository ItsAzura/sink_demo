/**
 * Sinch SDK Service
 * Manages Sinch client initialization, authentication, and call handling
 * 
 * ANTI-429 MEASURES:
 * - Token caching with expiry
 * - Singleton client pattern
 * - Initialization lock to prevent concurrent init
 * - Debounced token refresh
 */

import { getSinchConfig, getAuthToken } from './api';

// Global reference to Sinch client (SINGLETON)
let sinchClient = null;
let callClient = null;
let currentCall = null;

// Token cache to prevent excessive token requests
let cachedToken = null;
let tokenExpiryTime = null;
const TOKEN_CACHE_BUFFER = 60 * 1000; // Refresh 1 minute before expiry

// Initialization state
let isInitializing = false;
let currentUserId = null;

// Callbacks for UI updates
let callbacks = {
    onClientStarted: null,
    onClientFailed: null,
    onCallProgressing: null,
    onCallRinging: null,
    onCallEstablished: null,
    onCallEnded: null,
    onError: null
};

/**
 * Set callbacks for Sinch events
 * @param {Object} cb - Callback functions
 */
export function setSinchCallbacks(cb) {
    callbacks = { ...callbacks, ...cb };
}

/**
 * Get cached token or fetch new one
 * @param {string} userId 
 * @returns {Promise<string>} JWT token
 */
async function getCachedOrFreshToken(userId) {
    const now = Date.now();
    
    // Return cached token if valid and for same user
    if (cachedToken && tokenExpiryTime && currentUserId === userId) {
        if (now < tokenExpiryTime - TOKEN_CACHE_BUFFER) {
            console.log('[Sinch] Using cached token');
            return cachedToken;
        }
    }
    
    // Fetch new token
    console.log('[Sinch] Fetching new token for user:', userId);
    const token = await getAuthToken(userId);
    
    // Cache the token (assuming 10 minute expiry = 600 seconds)
    cachedToken = token;
    tokenExpiryTime = now + (600 * 1000); // 10 minutes in milliseconds
    currentUserId = userId;
    
    return token;
}

/**
 * Clear token cache
 */
function clearTokenCache() {
    cachedToken = null;
    tokenExpiryTime = null;
}

/**
 * Check if Sinch client is already initialized and running
 * @returns {boolean}
 */
export function isClientInitialized() {
    return sinchClient !== null && callClient !== null;
}

/**
 * Initialize and start the Sinch client
 * Implements singleton pattern to prevent 429 errors
 * 
 * @param {string} userId - Unique user identifier
 * @param {string} callerId - Caller ID for PSTN calls (E.164 format)
 * @returns {Promise<void>}
 */
export async function initializeSinchClient(userId, callerId) {
    // ANTI-429: Prevent concurrent initialization
    if (isInitializing) {
        console.warn('[Sinch] Initialization already in progress, skipping...');
        return;
    }
    
    // ANTI-429: Reuse existing client if same user
    if (sinchClient && currentUserId === userId && callClient) {
        console.log('[Sinch] Client already initialized for this user, reusing...');
        if (callbacks.onClientStarted) {
            callbacks.onClientStarted({ callClient });
        }
        return;
    }
    
    // If different user or client not working, terminate old client first
    if (sinchClient && currentUserId !== userId) {
        console.log('[Sinch] Different user, terminating old client...');
        terminateClient();
    }
    
    isInitializing = true;
    
    try {
        console.log('[Sinch] Initializing Sinch client for user:', userId);
        
        // Get configuration from backend
        const config = await getSinchConfig();
        console.log('[Sinch] Got configuration, App Key:', config.appKey);
        
        // Check if Sinch SDK is loaded (can be 'Sinch' or 'SinchRTC' depending on version)
        const SinchSDK = window.Sinch || window.SinchRTC;
        if (!SinchSDK) {
            throw new Error('Sinch SDK is not loaded. Please check if the SDK script is included.');
        }
        
        // Build Sinch client
        const builder = SinchSDK.getSinchClientBuilder()
            .applicationKey(config.appKey)
            .environmentHost(config.environment)
            .userId(userId);
        
        // Set caller ID if provided (for PSTN calls)
        if (callerId) {
            builder.callerIdentifier(callerId);
        }
        
        sinchClient = builder.build();
        currentUserId = userId;
        
        // Add client listener
        sinchClient.addListener({
            onClientStarted: (client) => {
                console.log('[Sinch] Client started successfully');
                isInitializing = false;
                callClient = client.callClient;
                
                // Add call client listener for incoming calls
                if (callClient) {
                    callClient.addListener({
                        onIncomingCall: (client, call) => {
                            console.log('[Sinch] Incoming call from:', call.remoteUserId);
                            // Handle incoming calls if needed
                        }
                    });
                }
                
                if (callbacks.onClientStarted) {
                    callbacks.onClientStarted(client);
                }
            },
            
            onClientFailed: (client, error) => {
                console.error('[Sinch] Client failed:', error);
                isInitializing = false;
                
                // Clear cached data on failure
                clearTokenCache();
                sinchClient = null;
                callClient = null;
                
                if (callbacks.onClientFailed) {
                    callbacks.onClientFailed(error);
                }
                if (callbacks.onError) {
                    callbacks.onError(`Client failed: ${error.message || error}`);
                }
            },
            
            onCredentialsRequired: async (client, clientRegistration) => {
                console.log('[Sinch] Credentials required, fetching token...');
                try {
                    // ANTI-429: Use cached token if available
                    const token = await getCachedOrFreshToken(userId);
                    console.log('[Sinch] Token received, registering...');
                    clientRegistration.register(token);
                } catch (error) {
                    console.error('[Sinch] Failed to get token:', error);
                    isInitializing = false;
                    clientRegistration.registerFailed();
                    if (callbacks.onError) {
                        callbacks.onError(`Authentication failed: ${error.message}`);
                    }
                }
            }
        });
        
        // Start the client
        console.log('[Sinch] Starting client...');
        sinchClient.start();
        
    } catch (error) {
        console.error('[Sinch] Initialization error:', error);
        isInitializing = false;
        
        // Clear state on error
        clearTokenCache();
        sinchClient = null;
        
        if (callbacks.onError) {
            callbacks.onError(`Initialization failed: ${error.message}`);
        }
        throw error;
    }
}

/**
 * Make a phone call to a PSTN number
 * @param {string} phoneNumber - Phone number in E.164 format (e.g., +14155550101)
 * @returns {Promise<Object>} Call object
 */
export async function makeCall(phoneNumber) {
    if (!callClient) {
        throw new Error('Sinch client is not started. Please wait for initialization.');
    }
    
    // Sanitize phone number - remove spaces, dashes, parentheses
    let cleanNumber = phoneNumber.replace(/[\s\-\(\)]/g, '');
    
    // Validate phone number format
    if (!cleanNumber.startsWith('+')) {
        cleanNumber = '+' + cleanNumber;
    }
    
    // Validate it only contains digits after +
    if (!/^\+\d+$/.test(cleanNumber)) {
        throw new Error('Phone number must contain only digits (E.164 format)');
    }
    
    console.log('[Sinch] Making call to:', cleanNumber);
    
    try {
        // Make the call - callPhoneNumber returns a Promise<Call>
        currentCall = await callClient.callPhoneNumber(cleanNumber);
        
        console.log('[Sinch] Call object received:', currentCall);
        console.log('[Sinch] Call state:', currentCall?.state);
        console.log('[Sinch] Call id:', currentCall?.id);
        
        // Add call listener
        if (currentCall && typeof currentCall.addListener === 'function') {
            currentCall.addListener({
                onCallProgressing: (call) => {
                    console.log('[Sinch] Call progressing...', call.state);
                    if (callbacks.onCallProgressing) {
                        callbacks.onCallProgressing(call);
                    }
                },
                
                onCallRinging: (call) => {
                    console.log('[Sinch] Call ringing...', call.state);
                    if (callbacks.onCallRinging) {
                        callbacks.onCallRinging(call);
                    }
                },
                
                onCallAnswered: (call) => {
                    console.log('[Sinch] Call answered', call.state);
                },
                
                onCallEstablished: (call) => {
                    console.log('[Sinch] Call established', call.state);
                    if (callbacks.onCallEstablished) {
                        callbacks.onCallEstablished(call);
                    }
                },
                
                onCallEnded: (call) => {
                    // Get detailed end reason
                    const endCause = call.endCause || call.details?.endCause || 'UNKNOWN';
                    const endCauseDesc = getEndCauseDescription(endCause);
                    
                    console.log('[Sinch] Call ended');
                    console.log('[Sinch] End cause:', endCause);
                    console.log('[Sinch] End cause description:', endCauseDesc);
                    console.log('[Sinch] Call details:', call.details);
                    
                    currentCall = null;
                    if (callbacks.onCallEnded) {
                        callbacks.onCallEnded({ ...call, endCauseDescription: endCauseDesc });
                    }
                }
            });
        } else {
            console.warn('[Sinch] Call object does not have addListener method');
            console.log('[Sinch] Call object keys:', currentCall ? Object.keys(currentCall) : 'null');
        }
        
        return currentCall;
    } catch (error) {
        console.error('[Sinch] Error making call:', error);
        currentCall = null;
        throw error;
    }
}

/**
 * Get human-readable description for call end cause
 */
function getEndCauseDescription(endCause) {
    const causes = {
        0: 'NONE - Call has not ended',
        1: 'TIMEOUT - Call timed out',
        2: 'DENIED - Call was denied/rejected',
        3: 'NO_ANSWER - No answer',
        4: 'FAILURE - Call failed (check credits, caller ID, or verified numbers)',
        5: 'HUNG_UP - Call was hung up',
        6: 'CANCELED - Call was canceled',
        7: 'OTHER_DEVICE_ANSWERED - Answered on another device',
        'NONE': 'Call has not ended',
        'TIMEOUT': 'Call timed out',
        'DENIED': 'Call was denied/rejected',  
        'NO_ANSWER': 'No answer',
        'FAILURE': 'Call failed (check credits, caller ID, or verified numbers)',
        'HUNG_UP': 'Call was hung up',
        'CANCELED': 'Call was canceled',
        'OTHER_DEVICE_ANSWERED': 'Answered on another device'
    };
    return causes[endCause] || `Unknown cause: ${endCause}`;
}

/**
 * Hang up the current call
 */
export function hangUp() {
    if (currentCall) {
        console.log('[Sinch] Hanging up call...');
        currentCall.hangup();
        currentCall = null;
    } else {
        console.log('[Sinch] No active call to hang up');
    }
}

/**
 * Terminate the Sinch client
 */
export function terminateClient() {
    if (sinchClient) {
        console.log('[Sinch] Terminating client...');
        try {
            sinchClient.terminate();
        } catch (e) {
            console.warn('[Sinch] Error terminating client:', e);
        }
        sinchClient = null;
        callClient = null;
        currentCall = null;
        isInitializing = false;
        // Keep token cache - can be reused if same user reconnects
    }
}

/**
 * Full cleanup including token cache
 */
export function fullCleanup() {
    terminateClient();
    clearTokenCache();
    currentUserId = null;
}

/**
 * Check if client is started
 * @returns {boolean}
 */
export function isClientStarted() {
    return callClient !== null;
}

/**
 * Check if there's an active call
 * @returns {boolean}
 */
export function isCallActive() {
    return currentCall !== null;
}

/**
 * Get current call info
 * @returns {Object|null}
 */
export function getCurrentCall() {
    return currentCall;
}

/**
 * Get current user ID
 * @returns {string|null}
 */
export function getCurrentUserId() {
    return currentUserId;
}
