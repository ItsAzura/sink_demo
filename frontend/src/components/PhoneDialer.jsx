import { useState, useEffect, useCallback, useRef } from 'react';
import {
    initializeSinchClient,
    setSinchCallbacks,
    makeCall,
    hangUp,
    isClientStarted,
    isCallActive,
    terminateClient,
    isClientInitialized,
    fullCleanup
} from '../services/sinch';
import { checkHealth } from '../services/api';

// Call status enum
const CallStatus = {
    IDLE: 'idle',
    CONNECTING: 'connecting',
    PROGRESSING: 'progressing',
    RINGING: 'ringing',
    ESTABLISHED: 'established',
    ENDED: 'ended'
};

function PhoneDialer() {
    // State
    const [phoneNumber, setPhoneNumber] = useState('');
    const [userId, setUserId] = useState('');
    const [callerId, setCallerId] = useState(import.meta.env.VITE_SINCH_CALLER_ID || '');
    const [callStatus, setCallStatus] = useState(CallStatus.IDLE);
    const [isClientReady, setIsClientReady] = useState(false);
    const [isInitializing, setIsInitializing] = useState(false);
    const [error, setError] = useState('');
    const [callDuration, setCallDuration] = useState(0);
    const [backendStatus, setBackendStatus] = useState('checking');
    const [logs, setLogs] = useState([]);

    // Add log entry
    const addLog = useCallback((message, type = 'info') => {
        const timestamp = new Date().toLocaleTimeString();
        setLogs(prev => [...prev.slice(-50), { timestamp, message, type }]);
    }, []);

    // Check backend health on mount
    useEffect(() => {
        const checkBackend = async () => {
            const isHealthy = await checkHealth();
            setBackendStatus(isHealthy ? 'online' : 'offline');
            addLog(isHealthy ? 'Backend connected' : 'Backend offline', isHealthy ? 'success' : 'error');
        };
        checkBackend();
    }, [addLog]);

    // Call duration timer
    useEffect(() => {
        let interval;
        if (callStatus === CallStatus.ESTABLISHED) {
            interval = setInterval(() => {
                setCallDuration(prev => prev + 1);
            }, 1000);
        } else {
            setCallDuration(0);
        }
        return () => clearInterval(interval);
    }, [callStatus]);

    // Setup Sinch callbacks
    useEffect(() => {
        setSinchCallbacks({
            onClientStarted: () => {
                setIsClientReady(true);
                setIsInitializing(false);
                addLog('Sinch client started successfully', 'success');
            },
            onClientFailed: (error) => {
                setIsClientReady(false);
                setIsInitializing(false);
                setError(`Client failed: ${error}`);
                addLog(`Client failed: ${error}`, 'error');
            },
            onCallProgressing: () => {
                setCallStatus(CallStatus.PROGRESSING);
                addLog('Call progressing...', 'info');
            },
            onCallRinging: () => {
                setCallStatus(CallStatus.RINGING);
                addLog('Phone is ringing...', 'info');
            },
            onCallEstablished: () => {
                setCallStatus(CallStatus.ESTABLISHED);
                addLog('Call established!', 'success');
            },
            onCallEnded: (call) => {
                setCallStatus(CallStatus.ENDED);
                const reason = call.endCauseDescription || call.endCause || 'Unknown';
                addLog(`Call ended. Reason: ${reason}`, call.endCause === 4 || call.endCause === 'FAILURE' ? 'error' : 'info');
                setTimeout(() => setCallStatus(CallStatus.IDLE), 2000);
            },
            onError: (errorMsg) => {
                setError(errorMsg);
                addLog(errorMsg, 'error');
            }
        });
    }, [addLog]);

    // Cleanup on unmount
    useEffect(() => {
        return () => {
            terminateClient();
        };
    }, []);

    // Format duration
    const formatDuration = (seconds) => {
        const mins = Math.floor(seconds / 60);
        const secs = seconds % 60;
        return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    };

    // Debounce ref to prevent rapid clicks (ANTI-429)
    const initDebounceRef = useRef(false);

    // Handle initialize client - with anti-429 protection
    const handleInitialize = async () => {
        if (!userId.trim()) {
            setError('Please enter a User ID');
            return;
        }

        // ANTI-429: Prevent rapid clicks
        if (initDebounceRef.current) {
            addLog('Please wait, initialization in progress...', 'info');
            return;
        }

        // ANTI-429: Check if already initialized
        if (isClientInitialized()) {
            addLog('Client already initialized, reusing connection', 'info');
            setIsClientReady(true);
            return;
        }

        initDebounceRef.current = true;
        setError('');
        setIsInitializing(true);
        addLog(`Initializing Sinch client for user: ${userId}`, 'info');

        try {
            await initializeSinchClient(userId, callerId);
        } catch (err) {
            setError(err.message);
            setIsInitializing(false);
        } finally {
            // Reset debounce after 3 seconds
            setTimeout(() => {
                initDebounceRef.current = false;
            }, 3000);
        }
    };

    // Handle make call
    const handleCall = async () => {
        if (!phoneNumber.trim()) {
            setError('Please enter a phone number');
            return;
        }

        // Add + if not present
        let formattedNumber = phoneNumber.trim();
        if (!formattedNumber.startsWith('+')) {
            formattedNumber = '+' + formattedNumber;
        }

        setError('');
        setCallStatus(CallStatus.CONNECTING);
        addLog(`Calling ${formattedNumber}...`, 'info');

        try {
            await makeCall(formattedNumber);
        } catch (err) {
            setError(err.message);
            setCallStatus(CallStatus.IDLE);
            addLog(`Call failed: ${err.message}`, 'error');
        }
    };

    // Handle hang up
    const handleHangUp = () => {
        addLog('Hanging up...', 'info');
        hangUp();
        setCallStatus(CallStatus.IDLE);
    };

    // Handle disconnect client (full cleanup including token cache)
    const handleDisconnect = () => {
        fullCleanup();
        setIsClientReady(false);
        setCallStatus(CallStatus.IDLE);
        initDebounceRef.current = false;
        addLog('Sinch client terminated and cache cleared', 'info');
    };

    // Get status display
    const getStatusDisplay = () => {
        switch (callStatus) {
            case CallStatus.CONNECTING:
                return { text: 'Connecting...', color: 'status-connecting' };
            case CallStatus.PROGRESSING:
                return { text: 'Calling...', color: 'status-progressing' };
            case CallStatus.RINGING:
                return { text: 'Ringing...', color: 'status-ringing' };
            case CallStatus.ESTABLISHED:
                return { text: `On Call - ${formatDuration(callDuration)}`, color: 'status-established' };
            case CallStatus.ENDED:
                return { text: 'Call Ended', color: 'status-ended' };
            default:
                return { text: 'Ready', color: 'status-idle' };
        }
    };

    const status = getStatusDisplay();
    const isInCall = [CallStatus.CONNECTING, CallStatus.PROGRESSING, CallStatus.RINGING, CallStatus.ESTABLISHED].includes(callStatus);

    return (
        <div className="phone-dialer">
            {/* Header */}
            <header className="dialer-header">
                <div className="logo">
                    <span className="logo-icon">📞</span>
                    <h1>Sinch Voice Demo</h1>
                </div>
                <div className={`backend-status ${backendStatus}`}>
                    <span className="status-dot"></span>
                    Backend: {backendStatus}
                </div>
            </header>

            {/* Main Content */}
            <main className="dialer-main">
                {/* Configuration Panel */}
                {!isClientReady && (
                    <section className="config-panel glass-card">
                        <h2>🔐 Configuration</h2>
                        <p className="config-description">
                            Enter your User ID and Caller ID to initialize the Sinch client.
                            The Caller ID should be a verified number from your Sinch dashboard.
                        </p>
                        
                        <div className="form-group">
                            <label htmlFor="userId">User ID</label>
                            <input
                                type="text"
                                id="userId"
                                value={userId}
                                onChange={(e) => setUserId(e.target.value)}
                                placeholder="Enter unique user ID (e.g., user123)"
                                disabled={isInitializing}
                            />
                        </div>

                        <div className="form-group">
                            <label htmlFor="callerId">Caller ID (E.164 format)</label>
                            <input
                                type="text"
                                id="callerId"
                                value={callerId}
                                onChange={(e) => setCallerId(e.target.value)}
                                placeholder="+1234567890"
                                disabled={isInitializing}
                            />
                            <small>This number will be shown to the recipient</small>
                        </div>

                        <button
                            className="btn btn-primary btn-large"
                            onClick={handleInitialize}
                            disabled={isInitializing || backendStatus !== 'online'}
                        >
                            {isInitializing ? (
                                <>
                                    <span className="spinner"></span>
                                    Connecting to Sinch...
                                </>
                            ) : (
                                '🚀 Initialize Sinch Client'
                            )}
                        </button>
                    </section>
                )}

                {/* Dialer Panel */}
                {isClientReady && (
                    <section className="call-panel glass-card">
                        {/* Status Display */}
                        <div className={`call-status ${status.color}`}>
                            <div className="status-indicator">
                                {isInCall && <span className="pulse-ring"></span>}
                                <span className="status-icon">
                                    {isInCall ? '📲' : '✅'}
                                </span>
                            </div>
                            <span className="status-text">{status.text}</span>
                        </div>

                        {/* Phone Number Input */}
                        <div className="phone-display">
                            <input
                                type="tel"
                                value={phoneNumber}
                                onChange={(e) => setPhoneNumber(e.target.value)}
                                placeholder="+1 234 567 8900"
                                disabled={isInCall}
                                className="phone-input"
                            />
                            {phoneNumber && !isInCall && (
                                <button 
                                    className="btn-clear"
                                    onClick={() => setPhoneNumber('')}
                                >
                                    ✕
                                </button>
                            )}
                        </div>

                        {/* Call Controls */}
                        <div className="call-controls">
                            {!isInCall ? (
                                <button
                                    className="btn btn-call"
                                    onClick={handleCall}
                                    disabled={!phoneNumber.trim()}
                                >
                                    <span className="call-icon">📞</span>
                                    Call
                                </button>
                            ) : (
                                <button
                                    className="btn btn-hangup"
                                    onClick={handleHangUp}
                                >
                                    <span className="hangup-icon">📵</span>
                                    End Call
                                </button>
                            )}
                        </div>

                        {/* Disconnect Button */}
                        <button
                            className="btn btn-secondary btn-disconnect"
                            onClick={handleDisconnect}
                            disabled={isInCall}
                        >
                            Disconnect Sinch Client
                        </button>
                    </section>
                )}

                {/* Error Display */}
                {error && (
                    <div className="error-banner">
                        <span className="error-icon">⚠️</span>
                        <span>{error}</span>
                        <button onClick={() => setError('')}>✕</button>
                    </div>
                )}

                {/* Logs Panel */}
                <section className="logs-panel glass-card">
                    <h3>📋 Activity Log</h3>
                    <div className="logs-container">
                        {logs.length === 0 ? (
                            <p className="no-logs">No activity yet</p>
                        ) : (
                            logs.map((log, index) => (
                                <div key={index} className={`log-entry log-${log.type}`}>
                                    <span className="log-time">{log.timestamp}</span>
                                    <span className="log-message">{log.message}</span>
                                </div>
                            ))
                        )}
                    </div>
                </section>
            </main>

            {/* Footer */}
            <footer className="dialer-footer">
                <p>
                    Sinch In-App Calling Demo | 
                    <a href="https://developers.sinch.com/docs/in-app-calling" target="_blank" rel="noopener noreferrer">
                        📚 Documentation
                    </a>
                </p>
            </footer>
        </div>
    );
}

export default PhoneDialer;
