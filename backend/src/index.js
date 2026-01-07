require('dotenv').config();

const express = require('express');
const cors = require('cors');
const authRoutes = require('./routes/auth');

const app = express();
const PORT = process.env.PORT || 3001;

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

// Start server
app.listen(PORT, () => {
    console.log(`
╔═══════════════════════════════════════════════════════════╗
║           Sinch Demo Backend Server                       ║
╠═══════════════════════════════════════════════════════════╣
║  Server running on: http://localhost:${PORT}                 ║
║  Frontend URL:      ${process.env.FRONTEND_URL || 'http://localhost:5173'}        ║
║                                                           ║
║  Endpoints:                                               ║
║  - GET  /api/health       Health check                    ║
║  - GET  /api/auth/config  Get Sinch configuration         ║
║  - POST /api/auth/token   Generate JWT token              ║
╚═══════════════════════════════════════════════════════════╝
    `);

    // Check configuration
    if (!process.env.SINCH_APP_KEY || !process.env.SINCH_APP_SECRET) {
        console.warn('\n⚠️  WARNING: SINCH_APP_KEY or SINCH_APP_SECRET not set!');
        console.warn('   Please update your .env file with your Sinch credentials.');
        console.warn('   Get your credentials from: https://dashboard.sinch.com/voice/apps\n');
    }
});
