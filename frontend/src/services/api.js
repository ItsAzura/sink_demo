/**
 * API Service for communicating with the backend
 */

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';

/**
 * Fetch Sinch configuration from backend
 * @returns {Promise<{appKey: string, environment: string}>}
 */
export async function getSinchConfig() {
    const response = await fetch(`${API_URL}/api/auth/config`);
    const data = await response.json();
    
    if (!data.success) {
        throw new Error(data.error || 'Failed to fetch Sinch configuration');
    }
    
    return {
        appKey: data.appKey,
        environment: data.environment
    };
}

/**
 * Get JWT token for Sinch authentication
 * @param {string} userId - User identifier
 * @returns {Promise<string>} JWT token
 */
export async function getAuthToken(userId) {
    const response = await fetch(`${API_URL}/api/auth/token`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ userId })
    });
    
    const data = await response.json();
    
    if (!data.success) {
        throw new Error(data.error || 'Failed to get authentication token');
    }
    
    return data.token;
}

/**
 * Check backend health
 * @returns {Promise<boolean>}
 */
export async function checkHealth() {
    try {
        const response = await fetch(`${API_URL}/api/health`);
        const data = await response.json();
        return data.success;
    } catch {
        return false;
    }
}

/**
 * Accept an incoming call
 * @param {string} callId - The call ID to accept
 * @returns {Promise<{conferenceId: string, callerNumber: string}>}
 */
export async function acceptCall(callId) {
    const response = await fetch(`${API_URL}/api/voice/accept`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ callId })
    });
    
    const data = await response.json();
    
    if (!data.success) {
        throw new Error(data.error || 'Failed to accept call');
    }
    
    return {
        conferenceId: data.conferenceId,
        callerNumber: data.callerNumber
    };
}

/**
 * Decline an incoming call
 * @param {string} callId - The call ID to decline
 * @returns {Promise<void>}
 */
export async function declineCall(callId) {
    const response = await fetch(`${API_URL}/api/voice/decline`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ callId })
    });
    
    const data = await response.json();
    
    if (!data.success) {
        throw new Error(data.error || 'Failed to decline call');
    }
}

/**
 * Hangup an accepted call (ends PSTN caller connection)
 * @param {string} callId - The call ID to hangup
 * @returns {Promise<void>}
 */
export async function hangupPstnCall(callId) {
    const response = await fetch(`${API_URL}/api/voice/hangup`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ callId })
    });
    
    const data = await response.json();
    
    if (!data.success) {
        throw new Error(data.error || 'Failed to hangup call');
    }
}
