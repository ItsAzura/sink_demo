import { useState, useEffect, useRef } from 'react';

/**
 * IncomingCallModal - Shows incoming call notification with accept/decline buttons
 */
function IncomingCallModal({ 
    isVisible, 
    callerNumber, 
    callId,
    onAccept, 
    onDecline,
    isProcessing 
}) {
    const [timeRemaining, setTimeRemaining] = useState(30);
    const audioContextRef = useRef(null);
    const oscillatorRef = useRef(null);
    
    // Play ringtone when visible and not processing
    useEffect(() => {
        // Stop ringtone if not visible OR if processing (accepting call)
        if (!isVisible || isProcessing) {
            // Stop ringtone
            if (audioContextRef.current) {
                try {
                    audioContextRef.current.close();
                } catch (e) {}
                audioContextRef.current = null;
            }
            if (!isVisible) {
                setTimeRemaining(30);
            }
            return;
        }
        
        // Create ringtone using Web Audio API
        try {
            const AudioContext = window.AudioContext || window.webkitAudioContext;
            audioContextRef.current = new AudioContext();
            
            const playRing = () => {
                if (!isVisible || !audioContextRef.current) return;
                
                const osc = audioContextRef.current.createOscillator();
                const gain = audioContextRef.current.createGain();
                
                osc.connect(gain);
                gain.connect(audioContextRef.current.destination);
                
                osc.frequency.value = 440; // A4 note
                osc.type = 'sine';
                gain.gain.value = 0.3;
                
                osc.start();
                osc.stop(audioContextRef.current.currentTime + 0.2);
                
                // Second beep
                setTimeout(() => {
                    if (!isVisible || !audioContextRef.current) return;
                    const osc2 = audioContextRef.current.createOscillator();
                    const gain2 = audioContextRef.current.createGain();
                    osc2.connect(gain2);
                    gain2.connect(audioContextRef.current.destination);
                    osc2.frequency.value = 480;
                    osc2.type = 'sine';
                    gain2.gain.value = 0.3;
                    osc2.start();
                    osc2.stop(audioContextRef.current.currentTime + 0.2);
                }, 250);
            };
            
            // Play immediately and then every 2 seconds
            playRing();
            const interval = setInterval(playRing, 2000);
            
            return () => {
                clearInterval(interval);
                if (audioContextRef.current) {
                    audioContextRef.current.close();
                    audioContextRef.current = null;
                }
            };
        } catch (e) {
            console.log('Could not play ringtone:', e);
        }
    }, [isVisible, isProcessing]);
    
    // Countdown timer
    useEffect(() => {
        if (!isVisible) {
            return;
        }
        
        const interval = setInterval(() => {
            setTimeRemaining(prev => {
                if (prev <= 1) {
                    // Auto decline on timeout
                    clearInterval(interval);
                    return 0;
                }
                return prev - 1;
            });
        }, 1000);
        
        return () => clearInterval(interval);
    }, [isVisible]);
    
    // Handle timeout - auto decline
    useEffect(() => {
        if (timeRemaining === 0 && isVisible) {
            onDecline();
        }
    }, [timeRemaining, isVisible, onDecline]);

    if (!isVisible) return null;
    
    // Format phone number for display
    const formatPhoneNumber = (number) => {
        if (!number) return 'Unknown';
        // Just return as-is if already formatted
        if (number.startsWith('+')) return number;
        return `+${number}`;
    };

    return (
        <div className="incoming-call-overlay">
            <div className="incoming-call-modal">
                {/* Ringing Animation */}
                <div className="ring-animation">
                    <div className="ring ring-1"></div>
                    <div className="ring ring-2"></div>
                    <div className="ring ring-3"></div>
                    <div className="phone-icon">📞</div>
                </div>
                
                {/* Caller Info */}
                <div className="caller-info">
                    <h2>Incoming Call</h2>
                    <p className="caller-number">{formatPhoneNumber(callerNumber)}</p>
                </div>
                
                {/* Timer */}
                <div className="call-timer">
                    Auto-decline in {timeRemaining}s
                </div>
                
                {/* Action Buttons */}
                <div className="call-actions">
                    <button 
                        className="btn btn-decline"
                        onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            console.log('[IncomingCallModal] Decline button clicked');
                            onDecline();
                        }}
                        disabled={isProcessing}
                        type="button"
                    >
                        <span className="btn-icon">📵</span>
                        <span>Decline</span>
                    </button>
                    
                    <button 
                        className="btn btn-accept"
                        onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            console.log('[IncomingCallModal] Accept button clicked');
                            onAccept();
                        }}
                        disabled={isProcessing}
                        type="button"
                    >
                        {isProcessing ? (
                            <>
                                <span className="spinner"></span>
                                <span>Connecting...</span>
                            </>
                        ) : (
                            <>
                                <span className="btn-icon">📞</span>
                                <span>Accept</span>
                            </>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
}

export default IncomingCallModal;
