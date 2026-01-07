const crypto = require('crypto');

/**
 * Generate JWT token for Sinch SDK authentication
 * Following Sinch documentation for token-based user registration
 * @see https://developers.sinch.com/docs/in-app-calling/js/application-authentication
 */
class SinchJwtGenerator {
    constructor(applicationKey, applicationSecret) {
        this.applicationKey = applicationKey;
        this.applicationSecret = applicationSecret;
    }

    /**
     * Generate a random nonce
     */
    generateNonce() {
        return crypto.randomUUID();
    }

    /**
     * Format date as YYYYMMDD
     */
    formatDate(date) {
        const year = date.getUTCFullYear();
        const month = String(date.getUTCMonth() + 1).padStart(2, '0');
        const day = String(date.getUTCDate()).padStart(2, '0');
        return `${year}${month}${day}`;
    }

    /**
     * Derive signing key from application secret
     * signingKey = HMAC256(BASE64-DECODE(applicationSecret), UTF8-ENCODE(FormatDate(now, "YYYYMMDD")))
     */
    deriveSigningKey(date) {
        const secretBuffer = Buffer.from(this.applicationSecret, 'base64');
        const dateString = this.formatDate(date);
        const hmac = crypto.createHmac('sha256', secretBuffer);
        hmac.update(dateString, 'utf8');
        return hmac.digest();
    }

    /**
     * Base64 URL encode
     */
    base64UrlEncode(data) {
        let base64;
        if (Buffer.isBuffer(data)) {
            base64 = data.toString('base64');
        } else if (typeof data === 'string') {
            base64 = Buffer.from(data, 'utf8').toString('base64');
        } else {
            base64 = Buffer.from(JSON.stringify(data)).toString('base64');
        }
        return base64
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/, '');
    }

    /**
     * Generate JWT token for Sinch authentication
     * @param {string} userId - User identifier
     * @param {number} expirySeconds - Token expiry in seconds (default 10 minutes)
     * @returns {string} JWT token
     */
    generateToken(userId, expirySeconds = 600) {
        const now = new Date();
        const iat = Math.floor(now.getTime() / 1000);
        const exp = iat + expirySeconds;
        const nonce = this.generateNonce();

        // JWT Header
        // kid format: hkdfv1-YYYYMMDD
        const header = {
            alg: 'HS256',
            kid: `hkdfv1-${this.formatDate(now)}`
        };

        // JWT Claims (Payload)
        const payload = {
            iss: `//rtc.sinch.com/applications/${this.applicationKey}`,
            sub: `//rtc.sinch.com/applications/${this.applicationKey}/users/${userId}`,
            iat: iat,
            exp: exp,
            nonce: nonce
        };

        // Encode header and payload
        const encodedHeader = this.base64UrlEncode(header);
        const encodedPayload = this.base64UrlEncode(payload);

        // Create signature
        const signingKey = this.deriveSigningKey(now);
        const signatureInput = `${encodedHeader}.${encodedPayload}`;
        const hmac = crypto.createHmac('sha256', signingKey);
        hmac.update(signatureInput);
        const signature = this.base64UrlEncode(hmac.digest());

        // Combine to form JWT
        return `${encodedHeader}.${encodedPayload}.${signature}`;
    }
}

module.exports = SinchJwtGenerator;
