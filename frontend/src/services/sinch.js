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

// Pending incoming call (for connectMxp approach)
// This stores the call object when SDK receives onIncomingCall
let pendingIncomingCall = null;

// Auto-answer flag (set to true when user accepts via WebSocket popup)
// When SDK receives incoming call, it will auto-answer if this is true
let shouldAutoAnswer = false;

// Audio element for playing incoming audio stream
let audioElement = null;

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
  onIncomingCall: null,  // NEW: for connectMxp incoming calls
  onError: null,
};

/**
 * Setup audio element to play incoming stream
 * @param {MediaStream} stream - The incoming audio stream
 */
// Audio context for analyzing and resuming audio
let globalAudioContext = null;

/**
 * Ensure AudioContext is running (fix for browser autoplay policies)
 */
export async function resumeAudioContext() {
  if (!globalAudioContext) {
    try {
      globalAudioContext = new (window.AudioContext || window.webkitAudioContext)();
    } catch (e) {
      console.warn('[Sinch] Could not create AudioContext:', e);
      return;
    }
  }

  if (globalAudioContext.state === 'suspended') {
    console.log('[Sinch] Resuming suspended AudioContext...');
    try {
      await globalAudioContext.resume();
      console.log('[Sinch] AudioContext resumed successfully');
    } catch (e) {
      console.error('[Sinch] Failed to resume AudioContext:', e);
    }
  }
}

/**
 * Setup audio element to play incoming stream
 * @param {MediaStream} stream - The incoming audio stream
 */
function setupAudioStream(stream) {
  if (!stream) {
    console.warn('[Sinch] No stream provided to setupAudioStream');
    return;
  }

  // Ensure AudioContext is active
  resumeAudioContext();

  console.log('[Sinch] Stream info:', {
    id: stream.id,
    active: stream.active,
    audioTracks: stream.getAudioTracks().length,
    videoTracks: stream.getVideoTracks().length,
  });

  // Log audio track details
  const audioTracks = stream.getAudioTracks();
  audioTracks.forEach((track, i) => {
    console.log(`[Sinch] Audio track ${i}:`, {
      id: track.id,
      enabled: track.enabled,
      muted: track.muted,
      readyState: track.readyState,
      label: track.label,
    });

    // Ensure track is enabled and not muted
    if (!track.enabled) {
      console.log(`[Sinch] Enabling audio track ${i}`);
      track.enabled = true;
    }
    if (track.muted) {
      console.log(`[Sinch] Unmuting audio track ${i}`);
      track.muted = false;
    }
  });

  // Create audio element if not exists
  if (!audioElement) {
    audioElement = new Audio();
    audioElement.autoplay = true;
    audioElement.playsInline = true;
    audioElement.volume = 1.0;
    // CRITICAL: Set output device to default (can be configurable later)
    if (audioElement.setSinkId) {
        // audioElement.setSinkId('default'); 
    }
    console.log('[Sinch] Created new audio element');
  }

  // FORCE RELOAD STREAM
  // This is critical: clear srcObject then set it again to force browser to re-attach
  if (audioElement.srcObject !== stream) {
      console.log('[Sinch] Attaching new stream to audio element...');
      audioElement.srcObject = null;
      audioElement.srcObject = stream;
  }

  // Ensure audio element is not muted
  audioElement.muted = false;
  
  // Try to play
  const playAudio = async () => {
    try {
      await resumeAudioContext(); // Ensure context is running before play
      
      // Volume full immediately
      if (audioElement) audioElement.volume = 1.0;
      
      await audioElement.play();
      console.log('[Sinch] Audio playback started successfully! (Instant volume)');
      
    } catch (err) {
      console.warn('[Sinch] Autoplay blocked, waiting for interaction:', err);
    }
  };

  if (audioElement.readyState >= 2) {
    playAudio();
  } else {
    audioElement.oncanplay = playAudio;
    // Fallback
    setTimeout(playAudio, 500);
  }
}

/**
 * Request microphone permission before joining call
 * This ensures the browser has mic access
 * We just check permission - Sinch SDK will request its own stream
 */
async function requestMicrophonePermission() {
  try {
    console.log('[Sinch] Requesting microphone permission...');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    console.log('[Sinch] Microphone permission granted');
    console.log('[Sinch] Test mic stream:', {
      id: stream.id,
      active: stream.active,
      audioTracks: stream.getAudioTracks().length,
    });
    stream.getAudioTracks().forEach((track, i) => {
      console.log(`[Sinch] Test mic track ${i}:`, {
        id: track.id,
        enabled: track.enabled,
        muted: track.muted,
        readyState: track.readyState,
        label: track.label,
      });
    });
    // Stop the test stream - Sinch SDK will request its own
    stream.getTracks().forEach((track) => track.stop());
    console.log(
      '[Sinch] Test mic stream stopped, Sinch SDK will request its own'
    );
    return true;
  } catch (err) {
    console.error('[Sinch] Microphone permission denied:', err);
    return false;
  }
}

/**
 * Cleanup audio element
 */
function cleanupAudio() {
  if (audioElement) {
    audioElement.srcObject = null;
    audioElement.pause();
    console.log('[Sinch] Audio cleaned up');
  }
}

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
  tokenExpiryTime = now + 600 * 1000; // 10 minutes in milliseconds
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
      throw new Error(
        'Sinch SDK is not loaded. Please check if the SDK script is included.'
      );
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

        // Add call client listener for incoming calls (CONNECTMXP APPROACH)
        // When using connectMxp, Sinch SDK receives onIncomingCall directly
        // Add call client listener for incoming calls (CONNECTMXP APPROACH)
        // When using connectMxp, Sinch SDK receives onIncomingCall directly
        if (callClient) {
          callClient.addListener({
            onIncomingCall: async (client, call) => {
              console.log('[Sinch] ========== SDK INCOMING CALL (connectMxp) ==========');
              console.log('[Sinch] SDK received incoming call from:', call.remoteUserId);
              console.log('[Sinch] Call ID:', call.id);
              console.log('[Sinch] Call state:', call.state);
              console.log('[Sinch] Call headers:', call.headers);
              console.log('[Sinch] shouldAutoAnswer:', shouldAutoAnswer);
              
              // Store the call object
              pendingIncomingCall = call;
              
              // Get caller info from headers
              const callerNumber = call.headers?.['x-caller-number'] || call.remoteUserId || 'Unknown';
              const pstnCallId = call.headers?.['x-call-id'] || call.id;
              
              console.log('[Sinch] Caller number:', callerNumber);
              console.log('[Sinch] PSTN Call ID:', pstnCallId);
              
              // Add listeners to track call state
              call.addListener({
                onCallProgressing: (c) => {
                  console.log('[Sinch] Incoming call progressing...', c.state);
                },
                
                onCallEstablished: (c) => {
                  console.log('[Sinch] ✅ Incoming call ESTABLISHED!');
                  console.log('[Sinch] Call state:', c.state);
                  
                  // Reset auto-answer flag
                  shouldAutoAnswer = false;
                  
                  // CRITICAL: Setup audio stream to hear the caller
                  if (c.incomingStream) {
                    console.log('[Sinch] Setting up incoming audio stream...');
                    setupAudioStream(c.incomingStream);
                    
                    // Double-check audio after delay
                    setTimeout(() => {
                      if (c.incomingStream && c.incomingStream.active) {
                        console.log('[Sinch] Re-checking audio stream...');
                        setupAudioStream(c.incomingStream);
                      }
                    }, 500);
                  } else {
                    console.warn('[Sinch] ⚠️ No incoming stream available!');
                  }
                  
                  // Log outgoing stream (your microphone)
                  if (c.outgoingStream) {
                    console.log('[Sinch] Outgoing stream (mic):', {
                      id: c.outgoingStream.id,
                      active: c.outgoingStream.active,
                      audioTracks: c.outgoingStream.getAudioTracks().length,
                    });
                    // Ensure outgoing tracks are enabled
                    c.outgoingStream.getAudioTracks().forEach((track, i) => {
                      if (!track.enabled) {
                        console.log(`[Sinch] Enabling outgoing track ${i}`);
                        track.enabled = true;
                      }
                    });
                  } else {
                    console.warn('[Sinch] ⚠️ No outgoing stream - caller cannot hear you!');
                  }
                  
                  // Update current call reference
                  currentCall = c;
                  pendingIncomingCall = null;
                  
                  if (callbacks.onCallEstablished) {
                    callbacks.onCallEstablished(c);
                  }
                },
                
                onCallEnded: (c) => {
                  const endCause = c.endCause || c.details?.endCause || 'UNKNOWN';
                  console.log('[Sinch] Incoming call ended. Cause:', endCause);
                  
                  // Reset auto-answer flag
                  shouldAutoAnswer = false;
                  
                  cleanupAudio();
                  currentCall = null;
                  pendingIncomingCall = null;
                  
                  if (callbacks.onCallEnded) {
                    callbacks.onCallEnded({
                      ...c,
                      endCauseDescription: getEndCauseDescription(endCause),
                    });
                  }
                },
              });
              
              // AUTO-ANSWER if flag is set
              // This happens when user already clicked Accept on WebSocket popup
              if (shouldAutoAnswer) {
                console.log('[Sinch] 🔔 Auto-answering call (user already clicked Accept)...');
                
                // Request microphone permission first
                const hasMic = await requestMicrophonePermission();
                if (!hasMic) {
                  console.error('[Sinch] Microphone permission denied!');
                  if (callbacks.onError) {
                    callbacks.onError('Microphone permission denied');
                  }
                  return;
                }
                
                // Answer the call
                console.log('[Sinch] Calling call.answer()...');
                call.answer();
                currentCall = call;
                console.log('[Sinch] ✅ Call answered, waiting for onCallEstablished...');
                
              } else {
                // Notify UI about incoming call (user needs to click Accept)
                console.log('[Sinch] Notifying UI about incoming call...');
                if (callbacks.onIncomingCall) {
                  callbacks.onIncomingCall({
                    callId: call.id,
                    callerNumber: callerNumber,
                    remoteUserId: call.remoteUserId,
                    call: call,
                  });
                }
              }
            },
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
      },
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
    throw new Error(
      'Sinch client is not started. Please wait for initialization.'
    );
  }

  // Sanitize phone number - remove spaces, dashes, parentheses
  let cleanNumber = phoneNumber.replace(/[\s\-()]/g, '');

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
          // Setup audio stream
          if (call.incomingStream) {
            setupAudioStream(call.incomingStream);
          }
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
          // Setup audio stream when established
          if (call.incomingStream) {
            setupAudioStream(call.incomingStream);
          }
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

          // Cleanup audio
          cleanupAudio();

          currentCall = null;
          if (callbacks.onCallEnded) {
            callbacks.onCallEnded({
              ...call,
              endCauseDescription: endCauseDesc,
            });
          }
        },
      });
    } else {
      console.warn('[Sinch] Call object does not have addListener method');
      console.log(
        '[Sinch] Call object keys:',
        currentCall ? Object.keys(currentCall) : 'null'
      );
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
    NONE: 'Call has not ended',
    TIMEOUT: 'Call timed out',
    DENIED: 'Call was denied/rejected',
    NO_ANSWER: 'No answer',
    FAILURE: 'Call failed (check credits, caller ID, or verified numbers)',
    HUNG_UP: 'Call was hung up',
    CANCELED: 'Call was canceled',
    OTHER_DEVICE_ANSWERED: 'Answered on another device',
  };
  return causes[endCause] || `Unknown cause: ${endCause}`;
}

/**
 * Hang up the current call
 */
export function hangUp() {
  if (currentCall) {
    console.log('[Sinch] Hanging up call...');
    // Log stack trace to see who called hangUp
    console.log('[Sinch] hangUp called from:', new Error().stack);
    currentCall.hangup();
    currentCall = null;
  } else if (pendingIncomingCall) {
    // Also handle pending incoming call
    console.log('[Sinch] Hanging up pending incoming call...');
    pendingIncomingCall.hangup();
    pendingIncomingCall = null;
  } else {
    console.log('[Sinch] No active call to hang up');
  }
}

/**
 * Answer incoming call (for connectMxp approach)
 * This is called when user clicks Accept on the incoming call UI
 * @returns {boolean} true if call was answered, false if no pending call
 */
export async function answerIncomingCall() {
  if (!pendingIncomingCall) {
    console.warn('[Sinch] No pending incoming call to answer');
    return false;
  }

  console.log('[Sinch] ========== ANSWERING INCOMING CALL ==========');
  console.log('[Sinch] Call ID:', pendingIncomingCall.id);
  console.log('[Sinch] Caller:', pendingIncomingCall.remoteUserId);

  // Request microphone permission first
  const hasMicPermission = await requestMicrophonePermission();
  if (!hasMicPermission) {
    console.error('[Sinch] Microphone permission denied, cannot answer call');
    return false;
  }

  try {
    // Answer the call - this connects audio both ways
    console.log('[Sinch] Calling call.answer()...');
    pendingIncomingCall.answer();
    
    // Update current call reference (will be set again in onCallEstablished)
    currentCall = pendingIncomingCall;
    
    console.log('[Sinch] ✅ Call answered successfully');
    console.log('[Sinch] Waiting for onCallEstablished callback...');
    
    return true;
  } catch (error) {
    console.error('[Sinch] Error answering call:', error);
    return false;
  }
}

/**
 * Decline incoming call (for connectMxp approach)
 * This is called when user clicks Decline on the incoming call UI
 * @returns {boolean} true if call was declined, false if no pending call
 */
export function declineIncomingCall() {
  if (!pendingIncomingCall) {
    console.warn('[Sinch] No pending incoming call to decline');
    return false;
  }

  console.log('[Sinch] ========== DECLINING INCOMING CALL ==========');
  console.log('[Sinch] Call ID:', pendingIncomingCall.id);

  try {
    // Hang up the pending call
    pendingIncomingCall.hangup();
    pendingIncomingCall = null;
    
    console.log('[Sinch] ✅ Call declined successfully');
    return true;
  } catch (error) {
    console.error('[Sinch] Error declining call:', error);
    pendingIncomingCall = null;
    return false;
  }
}

/**
 * Check if there's a pending incoming call
 * @returns {boolean}
 */
export function hasPendingIncomingCall() {
  return pendingIncomingCall !== null;
}

/**
 * Get pending incoming call info
 * @returns {Object|null}
 */
export function getPendingIncomingCallInfo() {
  if (!pendingIncomingCall) return null;
  return {
    callId: pendingIncomingCall.id,
    remoteUserId: pendingIncomingCall.remoteUserId,
    state: pendingIncomingCall.state,
  };
}

/**
 * Set auto-answer flag
 * When this is true, incoming calls will be automatically answered
 * @param {boolean} value
 */
export function setAutoAnswer(value) {
  console.log('[Sinch] Setting shouldAutoAnswer to:', value);
  shouldAutoAnswer = value;
}

/**
 * Get auto-answer flag
 * @returns {boolean}
 */
export function getAutoAnswer() {
  return shouldAutoAnswer;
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

/**
 * Join a conference for incoming calls
 * The web user joins the conference that the PSTN caller is already in
 * @param {string} conferenceId - Conference ID to join
 * @returns {Promise<Object>} Conference call object
 */
export async function joinConference(conferenceId) {
  if (!callClient) {
    console.error('[Sinch] Cannot join conference - callClient is null');
    throw new Error(
      'Sinch client is not started. Please wait for initialization.'
    );
  }

  // Prevent duplicate joins
  if (currentCall) {
    console.log('[Sinch] Already in a call, cannot join conference');
    throw new Error('Already in a call');
  }

  // Request microphone permission first
  const hasMicPermission = await requestMicrophonePermission();
  if (!hasMicPermission) {
    throw new Error('Microphone permission is required for voice calls');
  }

  console.log('[Sinch] User explicitly joining conference:', conferenceId);
  console.log('[Sinch] callClient available:', !!callClient);
  console.log(
    '[Sinch] callClient.callConference available:',
    typeof callClient.callConference
  );

  try {
    // Set audio constraints for better quality
    if (callClient.setAudioTrackConstraints) {
      callClient.setAudioTrackConstraints({
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      });
      console.log('[Sinch] Audio constraints set');
    }

    // IMPORTANT: Resume Audio Context before joining
    await resumeAudioContext();

    // Call conference using the Sinch SDK
    console.log('[Sinch] Calling callClient.callConference...');

    // callConference only takes conferenceId and optional headers
    currentCall = await callClient.callConference(conferenceId);

    console.log('[Sinch] Conference call object received:', currentCall);
    console.log('[Sinch] Conference call state:', currentCall?.state);

    // Setup audio - CRITICAL for hearing the other party
    // Force setup immediately if stream exists
    if (currentCall.incomingStream) {
      console.log('[Sinch] Setting up audio stream (immediate)...');
      setupAudioStream(currentCall.incomingStream);
    } 

    // Add call listener for conference call
    if (currentCall && typeof currentCall.addListener === 'function') {
      console.log('[Sinch] Adding call listeners...');
      currentCall.addListener({
        onCallProgressing: (call) => {
          console.log('[Sinch] Conference call progressing...', call.state);
          // Setup audio stream when progressing
          if (call.incomingStream) {
            setupAudioStream(call.incomingStream);
          }
          if (callbacks.onCallProgressing) {
            callbacks.onCallProgressing(call);
          }
        },

        onCallEstablished: (call) => {
          console.log('[Sinch] Conference call established!', call.state);
          // Setup audio stream when established - CRITICAL
          if (call.incomingStream) {
            console.log('[Sinch] Setting up audio stream (established)...');
            setupAudioStream(call.incomingStream);

            // Double-check audio is playing after a short delay
            setTimeout(() => {
              if (call.incomingStream && call.incomingStream.active) {
                console.log('[Sinch] Re-checking audio stream after delay...');
                setupAudioStream(call.incomingStream);
              }
            }, 500);

            // Triple-check after longer delay to ensure audio is working
            setTimeout(() => {
              if (call.incomingStream && call.incomingStream.active) {
                console.log('[Sinch] Final audio stream check...');
                const tracks = call.incomingStream.getAudioTracks();
                console.log('[Sinch] Incoming audio tracks:', tracks.length);
                tracks.forEach((track, i) => {
                  console.log(`[Sinch] Incoming track ${i}:`, {
                    enabled: track.enabled,
                    muted: track.muted,
                    readyState: track.readyState,
                  });
                  if (!track.enabled) {
                    console.log(`[Sinch] Enabling incoming audio track ${i}`);
                    track.enabled = true;
                  }
                });
                setupAudioStream(call.incomingStream);
              }
            }, 1500);
          } else {
            console.warn(
              '[Sinch] No incoming stream available - cannot hear other party!'
            );
          }
          // Log local stream info (outgoing audio) - CRITICAL for debugging
          if (call.outgoingStream) {
            console.log('[Sinch] Outgoing stream (established):', {
              id: call.outgoingStream.id,
              active: call.outgoingStream.active,
              audioTracks: call.outgoingStream.getAudioTracks().length,
            });
            call.outgoingStream.getAudioTracks().forEach((track, i) => {
              console.log(`[Sinch] Outgoing audio track ${i}:`, {
                id: track.id,
                enabled: track.enabled,
                muted: track.muted,
                readyState: track.readyState,
              });
              // Ensure track is enabled for sending audio
              if (!track.enabled) {
                console.log(`[Sinch] Enabling outgoing audio track ${i}`);
                track.enabled = true;
              }
              if (track.muted) {
                console.log(`[Sinch] Unmuting outgoing audio track ${i}`);
                track.muted = false;
              }
            });
          } else {
            console.warn(
              '[Sinch] No outgoing stream - microphone may not be captured!'
            );
            console.warn('[Sinch] Other party will not be able to hear you!');
          }
          if (callbacks.onCallEstablished) {
            callbacks.onCallEstablished(call);
          }
        },

        onCallEnded: (call) => {
          const endCause = call.endCause || call.details?.endCause || 'UNKNOWN';
          const endCauseDesc = getEndCauseDescription(endCause);

          console.log('[Sinch] Conference call ended');
          console.log('[Sinch] End cause:', endCause);
          console.log('[Sinch] End cause description:', endCauseDesc);
          console.log('[Sinch] Call details:', call.details);

          // Cleanup audio
          cleanupAudio();

          currentCall = null;
          if (callbacks.onCallEnded) {
            callbacks.onCallEnded({
              ...call,
              endCauseDescription: endCauseDesc,
            });
          }
        },
      });
      console.log('[Sinch] Call listeners added successfully');
    } else {
      console.warn(
        '[Sinch] Cannot add listeners - currentCall or addListener not available'
      );
    }

    return currentCall;
  } catch (error) {
    console.error('[Sinch] Error joining conference:', error);
    console.error('[Sinch] Error details:', error.message, error.stack);
    currentCall = null;
    throw error;
  }
}

/**
 * Leave current conference/call
 */
export function leaveConference() {
  hangUp();
}
