// server.js - Main server file
const express = require('express');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const axios = require('axios');
const validator = require('validator');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());
app.use(cors());

// In-memory storage (for demo purposes - in production use a database)
const urlStorage = new Map();
const clickStorage = new Map();

// Logging Middleware Integration
const logger = {
    log(stack, level, package, message) {
        // Make logging completely non-blocking
        setImmediate(async () => {
            try {
                await axios.post('http://70.244.56.144/evaluation-service/logs', {
                    stack: stack,
                    level: level,
                    package: package,
                    message: message
                }, {
                    timeout: 2000, // 2 second timeout
                    headers: {
                        'Content-Type': 'application/json'
                    }
                });
                console.log(`✓ Log sent: ${message}`);
            } catch (error) {
                // Fallback to local logging - don't show errors to keep console clean
                console.log(`[${level.toUpperCase()}] ${stack}:${package} - ${message}`);
            }
        });
    }
};

// Helper Functions
function generateShortcode() {
    return Math.random().toString(36).substr(2, 6);
}

function isValidShortcode(shortcode) {
    return /^[a-zA-Z0-9]{1,20}$/.test(shortcode);
}

function getClientIP(req) {
    return req.ip || req.connection.remoteAddress || req.socket.remoteAddress || 
           (req.connection.socket ? req.connection.socket.remoteAddress : null) || '127.0.0.1';
}

function getCoarseLocation(ip) {
    // Simplified location detection - in production use a proper IP geolocation service
    if (ip === '127.0.0.1' || ip === 'localhost') {
        return 'Local';
    }
    return 'Unknown Location'; // Placeholder
}

// API Endpoints

// 1. Create Short URL
app.post('/shorturls', async (req, res) => {
    try {
        logger.log('backend', 'info', 'route', 'Received request to create short URL');
        
        const { url, validity = 30, shortcode } = req.body;

        // Validate URL
        if (!url || !validator.isURL(url)) {
            logger.log('backend', 'error', 'handler', 'Invalid URL provided');
            return res.status(400).json({
                error: 'Invalid URL format',
                message: 'Please provide a valid URL'
            });
        }

        // Validate validity
        if (validity && (typeof validity !== 'number' || validity <= 0)) {
            logger.log('backend', 'error', 'handler', 'Invalid validity period');
            return res.status(400).json({
                error: 'Invalid validity period',
                message: 'Validity must be a positive number'
            });
        }

        let finalShortcode = shortcode;

        // If custom shortcode provided, validate it
        if (shortcode) {
            if (!isValidShortcode(shortcode)) {
                logger.log('backend', 'error', 'handler', 'Invalid shortcode format');
                return res.status(400).json({
                    error: 'Invalid shortcode format',
                    message: 'Shortcode must be alphanumeric and 1-20 characters long'
                });
            }

            // Check if shortcode already exists
            if (urlStorage.has(shortcode)) {
                logger.log('backend', 'error', 'handler', 'Shortcode collision detected');
                return res.status(409).json({
                    error: 'Shortcode already exists',
                    message: 'Please choose a different shortcode'
                });
            }
        } else {
            // Generate unique shortcode
            do {
                finalShortcode = generateShortcode();
            } while (urlStorage.has(finalShortcode));
        }

        // Calculate expiry time
        const expiryTime = new Date(Date.now() + validity * 60 * 1000);

        // Store URL data
        const urlData = {
            originalUrl: url,
            shortcode: finalShortcode,
            createdAt: new Date(),
            expiryTime: expiryTime,
            clickCount: 0
        };

        urlStorage.set(finalShortcode, urlData);
        clickStorage.set(finalShortcode, []);

        const shortLink = `http://localhost:${PORT}/${finalShortcode}`;

        logger.log('backend', 'info', 'service', `Short URL created successfully: ${finalShortcode}`);

        res.status(201).json({
            shortLink: shortLink,
            expiry: expiryTime.toISOString()
        });

    } catch (error) {
        logger.log('backend', 'fatal', 'handler', `Error creating short URL: ${error.message}`);
        res.status(500).json({
            error: 'Internal server error',
            message: 'Failed to create short URL'
        });
    }
});

// 2. Redirect to Original URL
app.get('/:shortcode', async (req, res) => {
    try {
        const { shortcode } = req.params;
        
        logger.log('backend', 'info', 'route', `Redirect request for shortcode: ${shortcode}`);

        // Check if shortcode exists
        const urlData = urlStorage.get(shortcode);
        if (!urlData) {
            logger.log('backend', 'warn', 'handler', `Shortcode not found: ${shortcode}`);
            return res.status(404).json({
                error: 'Short URL not found',
                message: 'The requested short URL does not exist'
            });
        }

        // Check if URL has expired
        if (new Date() > urlData.expiryTime) {
            logger.log('backend', 'warn', 'handler', `Expired shortcode accessed: ${shortcode}`);
            return res.status(410).json({
                error: 'Short URL expired',
                message: 'The short URL has expired'
            });
        }

        // Record click data
        const clickData = {
            timestamp: new Date(),
            referrer: req.get('Referrer') || 'Direct',
            userAgent: req.get('User-Agent') || 'Unknown',
            ip: getClientIP(req),
            location: getCoarseLocation(getClientIP(req))
        };

        const clicks = clickStorage.get(shortcode) || [];
        clicks.push(clickData);
        clickStorage.set(shortcode, clicks);

        // Update click count
        urlData.clickCount++;
        urlStorage.set(shortcode, urlData);

        logger.log('backend', 'info', 'service', `Redirecting to: ${urlData.originalUrl}`);

        // Redirect to original URL
        res.redirect(urlData.originalUrl);

    } catch (error) {
        logger.log('backend', 'fatal', 'handler', `Error in redirection: ${error.message}`);
        res.status(500).json({
            error: 'Internal server error',
            message: 'Failed to redirect'
        });
    }
});

// 3. Get Short URL Statistics
app.get('/shorturls/:shortcode', async (req, res) => {
    try {
        const { shortcode } = req.params;
        
        await logger.log('backend', 'info', 'route', `Statistics request for shortcode: ${shortcode}`);

        // Check if shortcode exists
        const urlData = urlStorage.get(shortcode);
        if (!urlData) {
            await logger.log('backend', 'warn', 'handler', `Statistics requested for non-existent shortcode: ${shortcode}`);
            return res.status(404).json({
                error: 'Short URL not found',
                message: 'The requested short URL does not exist'
            });
        }

        const clicks = clickStorage.get(shortcode) || [];

        const statistics = {
            shortcode: shortcode,
            originalUrl: urlData.originalUrl,
            createdAt: urlData.createdAt.toISOString(),
            expiryTime: urlData.expiryTime.toISOString(),
            totalClicks: urlData.clickCount,
            isExpired: new Date() > urlData.expiryTime,
            clickDetails: clicks.map(click => ({
                timestamp: click.timestamp.toISOString(),
                referrer: click.referrer,
                location: click.location,
                userAgent: click.userAgent
            }))
        };

        await logger.log('backend', 'info', 'service', `Statistics retrieved for shortcode: ${shortcode}`);

        res.status(200).json(statistics);

    } catch (error) {
        await logger.log('backend', 'fatal', 'handler', `Error retrieving statistics: ${error.message}`);
        res.status(500).json({
            error: 'Internal server error',
            message: 'Failed to retrieve statistics'
        });
    }
});

// Health check endpoint
app.get('/health', async (req, res) => {
    await logger.log('backend', 'info', 'service', 'Health check performed');
    res.status(200).json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime()
    });
});

// Error handling middleware
app.use((err, req, res, next) => {
    logger.log('backend', 'fatal', 'middleware', `Unhandled error: ${err.message}`);
    res.status(500).json({
        error: 'Internal server error',
        message: 'Something went wrong'
    });
});

// 404 handler
app.use((req, res) => {
    logger.log('backend', 'warn', 'route', `404 - Route not found: ${req.originalUrl}`);
    res.status(404).json({
        error: 'Route not found',
        message: 'The requested endpoint does not exist'
    });
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
    console.log('⚠️ Unhandled Rejection at:', promise, 'reason:', reason);
    // Don't exit the process - just log the error
});

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
    console.log('⚠️ Uncaught Exception:', error.message);
    // Don't exit the process - just log the error
});

// Start server
const server = app.listen(PORT, () => {
    console.log(`🚀 URL Shortener Microservice running on http://localhost:${PORT}`);
    console.log(`📊 Ready to accept requests!`);
    console.log(`📝 API Endpoints:`);
    console.log(`   POST /shorturls - Create short URL`);
    console.log(`   GET /:shortcode - Redirect to original URL`);
    console.log(`   GET /shorturls/:shortcode - Get statistics`);
    console.log(`\n💡 Test with: curl -X POST http://localhost:${PORT}/shorturls -H "Content-Type: application/json" -d "{\\"url\\":\\"https://www.google.com\\",\\"shortcode\\":\\"test1\\"}"`);
    
    // Log server start (non-blocking)
    logger.log('backend', 'info', 'service', `Server started on port ${PORT}`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
    console.log('🛑 Server shutting down gracefully');
    logger.log('backend', 'info', 'service', 'Server shutting down gracefully');
    server.close(() => {
        process.exit(0);
    });
});

process.on('SIGINT', () => {
    console.log('\n🛑 Received SIGINT, shutting down gracefully');
    server.close(() => {
        process.exit(0);
    });
});

module.exports = app;