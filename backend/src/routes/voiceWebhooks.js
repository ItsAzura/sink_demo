/**
 * Sinch Voice Webhooks
 *
 * Single callback URL handles all event types (ICE, ACE, DiCE)
 * The event type is determined by the 'event' field in request body
 */

const express = require('express');
const router = express.Router();
const { hangupCall, connectToConference, connectToMxp } = require('../utils/sinchApi');

// Store pending incoming calls (callId -> call info)
const pendingCalls = new Map();

// Store accepted calls so we can hangup later (callId -> call info)
const acceptedCalls = new Map();

// Store processed callIds to prevent duplicate notifications
const processedCalls = new Set();

// WebSocket server reference (set by index.js)
let wss = null;

/**
 * Set WebSocket server reference
 */
function setWebSocketServer(wsServer) {
  wss = wsServer;
}

/**
 * Broadcast message to all connected WebSocket clients
 */
function broadcast(message) {
  if (!wss) {
    console.warn('[Voice] WebSocket server not set');
    return;
  }

  const data = JSON.stringify(message);
  wss.clients.forEach((client) => {
    if (client.readyState === 1) {
      // WebSocket.OPEN
      client.send(data);
    }
  });
}

/**
 * POST /api/voice/callback
 * Single callback URL for all Sinch voice events
 */
router.post('/callback', async (req, res) => {
  const event = req.body.event;

  console.log(
    `[Voice] Received ${event} event:`,
    JSON.stringify(req.body, null, 2)
  );

  switch (event) {
    case 'ice':
      return handleICE(req, res);
    case 'ace':
      return handleACE(req, res);
    case 'dice':
      return handleDiCE(req, res);
    default:
      console.warn(`[Voice] Unknown event type: ${event}`);
      res.status(200).json({ message: 'Unknown event' });
  }
});

/**
 * Handle Incoming Call Event (ICE)
 * When someone calls the Sinch number
 *
 * PARK + CONNECTMXP FLOW:
 * 1. Park the caller (they hear ringback while waiting)
 * 2. Notify web client via WebSocket
 * 3. When user accepts, PATCH API connects caller to web user via connectMxp
 * 4. Web SDK receives onIncomingCall → auto-answers
 */
function handleICE(req, res) {
  const callId = req.body.callid || req.body.callId;
  const callerNumber = req.body.from || req.body.cli;
  const toInfo = req.body.to;
  const callResourceUrl = req.body.callResourceUrl;
  const domain = req.body.domain;

  console.log(`[Voice] ========== ICE EVENT ==========`);
  console.log(`[Voice] Call ID: ${callId}`);
  console.log(`[Voice] From: ${callerNumber}`);
  console.log(`[Voice] To: ${JSON.stringify(toInfo)}`);
  console.log(`[Voice] Domain: ${domain}`);

  // Web SDK calls (this happens when connectMxp triggers ICE for web user)
  if (domain === 'mxp') {
    console.log(`[Voice] This is a web SDK call (mxp domain)`);
    
    // For conference calls
    if (toInfo?.type === 'conference') {
      const conferenceId = toInfo?.endpoint || toInfo;
      console.log(`[Voice] Web user joining conference: ${conferenceId}`);
      return res.json({
        instructions: [{ name: 'answer' }],
        action: { name: 'connectConf', conferenceId },
      });
    }
    
    // For connectMxp calls (username type) - just continue/answer
    console.log(`[Voice] Web user side of connectMxp call, answering...`);
    return res.json({
      instructions: [{ name: 'answer' }],
      action: { name: 'continue' },
    });
  }

  // Already processed
  if (processedCalls.has(callId)) {
    console.log(`[Voice] Call ${callId} already processed`);
    return res.json({ instructions: [], action: { name: 'hangup' } });
  }

  // Already pending (Sinch retry)
  if (pendingCalls.has(callId)) {
    console.log(`[Voice] Call ${callId} pending, continuing park`);
    return res.json({
      instructions: [],
      action: { name: 'park', locale: 'en-US', holdPrompt: '#ri', maxDuration: 120 },
    });
  }

  // Store pending call (no conferenceId needed for connectMxp)
  const callInfo = {
    callId,
    callerNumber,
    calledNumber: toInfo?.endpoint || toInfo,
    callResourceUrl,
    timestamp: Date.now(),
    status: 'pending',
  };
  pendingCalls.set(callId, callInfo);

  console.log(`[Voice] ========== PARK + CONNECTMXP FLOW ==========`);
  console.log(`[Voice] Parking caller, waiting for web user to accept`);

  // Notify frontend via WebSocket
  broadcast({
    type: 'incoming_call',
    data: { callId, callerNumber },
  });

  // Timeout (2 minutes)
  setTimeout(async () => {
    if (pendingCalls.has(callId) && pendingCalls.get(callId).status === 'pending') {
      console.log(`[Voice] Call ${callId} timed out`);
      try {
        await hangupCall(callResourceUrl);
      } catch (e) {
        console.error(`[Voice] Hangup error:`, e.message);
      }
      pendingCalls.delete(callId);
      broadcast({ type: 'call_timeout', data: { callId } });
    }
  }, 120000);

  // Park caller with ringback/ringing tone (2 minutes max)
  // NOTE: Using holdPrompt with #ri (ringing) to ensure caller hears something
  // Without a prompt, some carriers may disconnect
  console.log(`[Voice] Response: park (maxDuration: 120s)`);
  res.json({
    instructions: [],
    action: {
      name: 'park',
      locale: 'en-US',
      holdPrompt: '#ri',  // Ring tone while waiting
      maxDuration: 120,
    },
  });
}

/**
 * Handle Answered Call Event (ACE)
 * Called when a call leg is answered/connected
 * This is important for conference calls - it confirms the PSTN caller has joined
 */
function handleACE(req, res) {
  const callId = req.body.callid || req.body.callId;
  const toInfo = req.body.to;
  const callResourceUrl = req.body.callResourceUrl;
  const domain = req.body.domain;

  console.log(`[Voice] ========== ACE EVENT ==========`);
  console.log(`[Voice] ACE - Call ${callId} answered`);
  console.log(`[Voice] ACE - Domain: ${domain}`);
  console.log(`[Voice] ACE - To info: ${JSON.stringify(toInfo, null, 2)}`);
  console.log(`[Voice] ACE - Full body:`, JSON.stringify(req.body, null, 2));

  // Check if this is a conference connection (PSTN caller joining)
  const isConferenceConnection =
    toInfo?.type === 'conference' ||
    (typeof toInfo === 'string' && toInfo.startsWith('conf_')) ||
    (toInfo?.endpoint && toInfo.endpoint.startsWith('conf_'));

  if (isConferenceConnection) {
    const conferenceId = toInfo?.endpoint || toInfo;
    console.log(
      `[Voice] ✅ ACE: PSTN caller (${callId}) has successfully joined conference: ${conferenceId}`
    );
    console.log(
      `[Voice] ✅ ACE: Conference ${conferenceId} is now active with PSTN participant`
    );
    console.log(
      `[Voice] ✅ ACE: Web user can now join this conference to communicate`
    );

    // Broadcast that conference is ready (optional - for debugging)
    broadcast({
      type: 'conference_ready',
      data: {
        callId,
        conferenceId,
        message: 'PSTN caller has joined conference',
        timestamp: new Date().toISOString(),
      },
    });
  } else if (domain === 'mxp') {
    // This is web user joining conference
    const conferenceId = toInfo?.endpoint || toInfo;
    console.log(
      `[Voice] ✅ ACE: Web user (${callId}) has joined conference: ${conferenceId}`
    );
    console.log(
      `[Voice] ✅ ACE: Conference ${conferenceId} should now have both participants`
    );
  } else {
    console.log(`[Voice] ACE: Regular call answered (not a conference)`);
  }

  // For conference calls, just acknowledge - don't send any action
  // The call is already connected to conference
  res.json({
    instructions: [],
    action: {
      name: 'continue',
    },
  });
}

/**
 * Handle Disconnected Call Event (DiCE)
 * Called when a call ends
 */
function handleDiCE(req, res) {
  const callId = req.body.callid || req.body.callId;
  const { reason, result, duration } = req.body;

  // Check if caller hung up while waiting (before user accepted)
  const callerHungUpWhileWaiting =
    pendingCalls.has(callId) && pendingCalls.get(callId).status === 'pending';

  console.log(
    `[Voice] Call ${callId} disconnected - reason: ${reason}, result: ${result}, duration: ${duration}s`
  );

  if (callerHungUpWhileWaiting) {
    console.log(`[Voice] Caller hung up while waiting (before user accepted)`);
  }

  // Clean up pending call
  if (pendingCalls.has(callId)) {
    pendingCalls.delete(callId);
  }

  // Notify web clients with more context
  broadcast({
    type: 'call_ended',
    data: {
      callId,
      reason: callerHungUpWhileWaiting ? 'CALLER_HUNG_UP_WAITING' : reason,
      result,
      wasWaiting: callerHungUpWhileWaiting,
    },
  });

  res.status(200).send('OK');
}

/**
 * POST /api/voice/accept
 * Web user accepts incoming call
 * 
 * PARK + CONFERENCE FLOW:
 * 1. PSTN caller was parked (waiting with ringback)
 * 2. User clicks Accept → this endpoint is called
 * 3. We PATCH the call with connectConf to put PSTN in conference
 * 4. Frontend joins same conference via SDK
 * 5. Audio is bridged through conference!
 */
router.post('/accept', async (req, res) => {
  const { callId } = req.body;

  console.log(`[Voice] Accept call request for ${callId}`);

  const callInfo = pendingCalls.get(callId);
  if (!callInfo) {
    console.log(`[Voice] Call ${callId} not found in pending calls`);
    return res.status(404).json({
      success: false,
      error: 'Call not found or already expired',
    });
  }

  // Generate conference ID if not exists
  if (!callInfo.conferenceId) {
    callInfo.conferenceId = `conf_${callId.substring(0, 8)}_${Date.now()}`;
  }

  // Prevent duplicate accept
  if (callInfo.status === 'accepted') {
    console.log(`[Voice] Call ${callId} already accepted`);
    return res.json({
      success: true,
      conferenceId: callInfo.conferenceId,
      callerNumber: callInfo.callerNumber,
    });
  }

  // Mark as accepted immediately
  callInfo.status = 'accepted';

  try {
    // Connect parked PSTN caller to conference
    console.log(`[Voice] ========== CONNECT TO CONFERENCE ==========`);
    console.log(`[Voice] Conference ID: ${callInfo.conferenceId}`);
    console.log(`[Voice] Call resource URL: ${callInfo.callResourceUrl}`);

    await connectToConference(callInfo.callResourceUrl, callInfo.conferenceId);

    console.log(`[Voice] PSTN caller connected to conference!`);
    console.log(`[Voice] Web user should now join conference via SDK`);

  } catch (error) {
    console.error(`[Voice] Failed to connect to conference:`, error.message);
    console.error(`[Voice] Error stack:`, error.stack);
    callInfo.status = 'pending';
    return res.status(500).json({
      success: false,
      error: `Failed to connect call: ${error.message}`,
    });
  }

  // Mark as processed
  processedCalls.add(callId);
  
  // Store in acceptedCalls for later hangup (when web user ends call)
  acceptedCalls.set(callId, {
    callResourceUrl: callInfo.callResourceUrl,
    conferenceId: callInfo.conferenceId,
    callerNumber: callInfo.callerNumber,
    acceptedAt: Date.now(),
  });
  
  pendingCalls.delete(callId);

  // Clean up after 10 minutes (call should be ended by then)
  setTimeout(() => {
    processedCalls.delete(callId);
    acceptedCalls.delete(callId);
  }, 600000);

  // Notify clients
  broadcast({
    type: 'call_accepted',
    data: {
      callId,
      conferenceId: callInfo.conferenceId,
    },
  });

  console.log(`[Voice] Accept complete, conference ID: ${callInfo.conferenceId}`);
  res.json({
    success: true,
    conferenceId: callInfo.conferenceId,
    callerNumber: callInfo.callerNumber,
  });
});

/**
 * POST /api/voice/hangup
 * End an accepted call (hangup PSTN caller)
 * Called when web user clicks End Call
 */
router.post('/hangup', async (req, res) => {
  const { callId } = req.body;

  console.log(`[Voice] Hangup call request for ${callId}`);

  // Check acceptedCalls first (for calls that were accepted)
  let callInfo = acceptedCalls.get(callId);
  
  // Also check pendingCalls (for calls still waiting)
  if (!callInfo) {
    callInfo = pendingCalls.get(callId);
  }

  if (!callInfo) {
    console.log(`[Voice] Call ${callId} not found in accepted or pending calls`);
    // Return success anyway - call might have already ended
    return res.json({ success: true, message: 'Call not found (may have already ended)' });
  }

  // Hang up the call using PATCH API
  try {
    console.log(`[Voice] Hanging up call with resource URL: ${callInfo.callResourceUrl}`);
    await hangupCall(callInfo.callResourceUrl);
    console.log(`[Voice] Call hung up successfully`);
  } catch (error) {
    console.error(`[Voice] Failed to hangup call:`, error.message);
    // Don't fail - call might have already ended from other side
  }

  // Clean up
  acceptedCalls.delete(callId);
  pendingCalls.delete(callId);

  // Notify clients
  broadcast({
    type: 'call_ended',
    data: { callId, reason: 'WEB_USER_HANGUP' },
  });

  console.log(`[Voice] Hangup complete for ${callId}`);
  res.json({ success: true });
});

/**
 * POST /api/voice/decline
 * Web user declines incoming call
 * Hang up the call using PATCH API
 */
router.post('/decline', async (req, res) => {
  const { callId } = req.body;

  console.log(`[Voice] Decline call request for ${callId}`);

  const callInfo = pendingCalls.get(callId);
  if (!callInfo) {
    return res.status(404).json({
      success: false,
      error: 'Call not found or already expired',
    });
  }

  // Hang up the call using PATCH API
  try {
    console.log(`[Voice] Hanging up declined call`);
    await hangupCall(callInfo.callResourceUrl);
    console.log(`[Voice] Call hung up successfully`);
  } catch (error) {
    console.error(`[Voice] Failed to hangup call:`, error);
    // Continue anyway - we'll still clean up the pending call
  }

  // Mark as processed to prevent duplicate ICE handling
  processedCalls.add(callId);

  // Remove from pending
  console.log(`[Voice] Call declined, removing from pending`);
  pendingCalls.delete(callId);

  // Clean up processedCalls after 5 minutes
  setTimeout(() => {
    processedCalls.delete(callId);
  }, 300000);

  // Notify all clients
  broadcast({
    type: 'call_declined',
    data: { callId },
  });

  res.json({ success: true });
});

/**
 * GET /api/voice/pending
 * Get list of pending calls (for debugging)
 */
router.get('/pending', (req, res) => {
  const calls = Array.from(pendingCalls.values());
  res.json({ success: true, calls });
});

module.exports = router;
module.exports.setWebSocketServer = setWebSocketServer;
