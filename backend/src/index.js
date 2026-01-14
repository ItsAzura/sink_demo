require('dotenv').config();

const express = require('express');
const cors = require('cors');
const http = require('http');
const { WebSocketServer } = require('ws');
const authRoutes = require('./routes/auth');
const voiceWebhooks = require('./routes/voiceWebhooks');

const app = express();
const PORT = process.env.PORT || 3001;

// Create HTTP server
const server = http.createServer(app);

// Create WebSocket server
const wss = new WebSocketServer({ server });

// Set WebSocket server in voice webhooks
voiceWebhooks.setWebSocketServer(wss);

// WebSocket connection handling
wss.on('connection', (ws, req) => {
    console.log('[WebSocket] Client connected from:', req.socket.remoteAddress);
    
    // Send welcome message
    ws.send(JSON.stringify({
        type: 'connected',
        message: 'WebSocket connected successfully'
    }));
    
    // Handle incoming messages
    ws.on('message', (message) => {
        console.log('[WebSocket] Received:', message.toString());
    });
    
    // Handle disconnect
    ws.on('close', () => {
        console.log('[WebSocket] Client disconnected');
    });
    
    // Handle errors
    ws.on('error', (error) => {
        console.error('[WebSocket] Error:', error);
    });
});

// Middleware
app.use(cors({
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    credentials: true
}));
app.use(express.json());

// Request logging middleware
app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
    next();
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/voice', voiceWebhooks);

// Health check endpoint
app.get('/api/health', (req, res) => {
    res.json({
        success: true,
        message: 'Sinch Demo Backend is running',
        timestamp: new Date().toISOString()
    });
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error('Server error:', err);
    res.status(500).json({
        success: false,
        error: 'Internal server error'
    });
});

// 404 handler
app.use((req, res) => {
    res.status(404).json({
        success: false,
        error: 'Endpoint not found'
    });
});

// Start server (using HTTP server for WebSocket support)
server.listen(PORT, () => {
    console.log(`
╔═══════════════════════════════════════════════════════════╗
║           Sinch Demo Backend Server                       ║
╠═══════════════════════════════════════════════════════════╣
║  Server running on: http://localhost:${PORT}                 ║
║  WebSocket URL:     ws://localhost:${PORT}                   ║
║  Frontend URL:      ${process.env.FRONTEND_URL || 'http://localhost:5173'}        ║
║                                                           ║
║  Endpoints:                                               ║
║  - GET  /api/health        Health check                   ║
║  - GET  /api/auth/config   Get Sinch configuration        ║
║  - POST /api/auth/token    Generate JWT token             ║
║  - POST /api/voice/callback  Sinch webhook (ICE/ACE/DiCE) ║
║  - POST /api/voice/accept  Accept incoming call           ║
║  - POST /api/voice/decline Decline incoming call          ║
╚═══════════════════════════════════════════════════════════╝
    `);

    // Check configuration
    if (!process.env.SINCH_APP_KEY || !process.env.SINCH_APP_SECRET) {
        console.warn('\n⚠️  WARNING: SINCH_APP_KEY or SINCH_APP_SECRET not set!');
        console.warn('   Please update your .env file with your Sinch credentials.');
        console.warn('   Get your credentials from: https://dashboard.sinch.com/voice/apps\n');
    }
});
