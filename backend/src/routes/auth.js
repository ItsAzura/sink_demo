const express = require('express');
const router = express.Router();
const SinchJwtGenerator = require('../utils/jwt');

// Cache for token generator instance
let jwtGenerator = null;

/**
 * Get or create JWT generator instance
 */
function getJwtGenerator() {
    if (!jwtGenerator) {
        const appKey = process.env.SINCH_APP_KEY;
        const appSecret = process.env.SINCH_APP_SECRET;

        if (!appKey || !appSecret) {
            throw new Error('SINCH_APP_KEY and SINCH_APP_SECRET must be set in environment variables');
        }

        jwtGenerator = new SinchJwtGenerator(appKey, appSecret);
    }
    return jwtGenerator;
}

/**
 * POST /api/auth/token
 * Generate JWT token for Sinch SDK authentication
 * 
 * Request body:
 * {
 *   "userId": "unique_user_identifier"
 * }
 * 
 * Response:
 * {
 *   "token": "jwt_token_string",
 *   "userId": "user_id",
 *   "expiresIn": 600
 * }
 */
router.post('/token', (req, res) => {
    try {
        const { userId } = req.body;

        if (!userId) {
            return res.status(400).json({
                success: false,
                error: 'userId is required'
            });
        }

        // Validate userId format (alphanumeric and underscores only)
        if (!/^[a-zA-Z0-9_-]+$/.test(userId)) {
            return res.status(400).json({
                success: false,
                error: 'userId must contain only alphanumeric characters, underscores, and hyphens'
            });
        }

        const generator = getJwtGenerator();
        const expirySeconds = 600; // 10 minutes
        const token = generator.generateToken(userId, expirySeconds);

        console.log(`[${new Date().toISOString()}] Generated token for user: ${userId}`);

        res.json({
            success: true,
            token: token,
            userId: userId,
            expiresIn: expirySeconds
        });
    } catch (error) {
        console.error('Error generating token:', error.message);
        res.status(500).json({
            success: false,
            error: 'Failed to generate authentication token'
        });
    }
});

/**
 * GET /api/auth/config
 * Get public Sinch configuration (App Key only, NOT the secret)
 */
router.get('/config', (req, res) => {
    const appKey = process.env.SINCH_APP_KEY;

    if (!appKey) {
        return res.status(500).json({
            success: false,
            error: 'Sinch configuration not available'
        });
    }

    res.json({
        success: true,
        appKey: appKey,
        environment: 'ocra.api.sinch.com'
    });
});

module.exports = router;
