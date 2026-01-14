/**
 * Sinch REST API Utility
 * Handles calls to Sinch Voice REST API for managing ongoing calls
 */

const crypto = require('crypto');

/**
 * Generate Basic Auth header for Sinch API
 */
function getAuthHeader() {
    const appKey = process.env.SINCH_APP_KEY;
    const appSecret = process.env.SINCH_APP_SECRET;
    const credentials = Buffer.from(`${appKey}:${appSecret}`).toString('base64');
    return `Basic ${credentials}`;
}

/**
 * Update an ongoing call with SVAML instructions
 * @param {string} callResourceUrl - The full call resource URL from ICE event
 * @param {object} svaml - SVAML object with instructions and action
 */
async function updateCall(callResourceUrl, svaml) {
    console.log(`[Sinch API] Updating call at ${callResourceUrl} with:`, JSON.stringify(svaml, null, 2));
    
    const response = await fetch(callResourceUrl, {
        method: 'PATCH',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': getAuthHeader()
        },
        body: JSON.stringify(svaml)
    });
    
    if (!response.ok) {
        const errorText = await response.text();
        console.error(`[Sinch API] Update call failed: ${response.status} - ${errorText}`);
        throw new Error(`Failed to update call: ${response.status}`);
    }
    
    console.log(`[Sinch API] Call updated successfully`);
    return true;
}

/**
 * Hang up an ongoing call
 * @param {string} callResourceUrl - The full call resource URL from ICE event
 */
async function hangupCall(callResourceUrl) {
    const svaml = {
        instructions: [],
        action: {
            name: 'hangup'
        }
    };
    
    return updateCall(callResourceUrl, svaml);
}

/**
 * Connect a call to a conference
 * @param {string} callResourceUrl - The full call resource URL from ICE event
 * @param {string} conferenceId - The conference ID to join
 */
async function connectToConference(callResourceUrl, conferenceId) {
    const svaml = {
        instructions: [
            {
                name: 'answer'
            }
        ],
        action: {
            name: 'connectConf',
            conferenceId: conferenceId,
            // CRITICAL: Enable mixer for proper audio mixing in conference
            // This ensures all participants can hear each other
            enableMixer: true
        }
    };
    
    console.log(`[Sinch API] Connecting call to conference ${conferenceId} with enableMixer=true`);
    return updateCall(callResourceUrl, svaml);
}

/**
 * Connect a parked call to a web user via connectMxp
 * This will trigger onIncomingCall in the web user's SDK
 * @param {string} callResourceUrl - The full call resource URL from ICE event
 * @param {string} targetUserId - The web user ID to connect to
 * @param {string} callerNumber - The caller's phone number (for headers)
 * @param {string} callId - The original call ID (for headers)
 */
async function connectToMxp(callResourceUrl, targetUserId, callerNumber, callId) {
    const svaml = {
        instructions: [],
        action: {
            name: 'connectMxp',
            destination: {
                type: 'username',
                endpoint: targetUserId
            },
            callheaders: [
                { key: 'x-caller-number', value: String(callerNumber || '') },
                { key: 'x-call-id', value: String(callId || '') }
            ]
        }
    };
    
    console.log(`[Sinch API] ========== CONNECT MXP ==========`);
    console.log(`[Sinch API] Target user: "${targetUserId}"`);
    console.log(`[Sinch API] Call resource URL: ${callResourceUrl}`);
    console.log(`[Sinch API] SVAML:`, JSON.stringify(svaml, null, 2));
    
    return updateCall(callResourceUrl, svaml);
}

module.exports = {
    updateCall,
    hangupCall,
    connectToConference,
    connectToMxp
};
