const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const RedisStore = require('connect-redis').default;
const passport = require('passport');
require('dotenv').config();

// Configuration des modules personnalisés
const { connectDB, connectRedis } = require('./config/database');
const logger = require('./config/logger');
const { configurePassport } = require('./config/passport');
const errorHandler = require('./middleware/errorHandler');
const authMiddleware = require('./middleware/auth');

// Routes
const authRoutes = require('./routes/auth');
const taskRoutes = require('./routes/tasks');
const userRoutes = require('./routes/users');
const categoryRoutes = require('./routes/categories');

const app = express();
const PORT = process.env.PORT || 3000;

// Configuration Redis pour les sessions
let redisClient;

async function initializeApp() {
    try {
        // Connexion à la base de données
        await connectDB();
        logger.info('Base de données connectée');

        // Connexion à Redis
        redisClient = await connectRedis();
        logger.info('Redis connecté');

        // Configuration de Passport
        configurePassport();

        // Middleware de sécurité
        app.use(helmet({
            contentSecurityPolicy: {
                directives: {
                    defaultSrc: ["'self'"],
                    styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
                    fontSrc: ["'self'", "https://fonts.gstatic.com"],
                    scriptSrc: ["'self'", "https://accounts.google.com", "https://apis.google.com"],
                    imgSrc: ["'self'", "data:", "https:"],
                    connectSrc: ["'self'", "https://accounts.google.com"]
                }
            },
            crossOriginEmbedderPolicy: false
        }));

        // CORS configuré
        app.use(cors({
            origin: [
                process.env.FRONTEND_URL,
                'http://localhost:3000',
                'https://localhost:3000'
            ],
            credentials: true,
            optionsSuccessStatus: 200
        }));

        // Compression
        app.use(compression());

        // Logging des requêtes
        app.use(morgan('combined', { stream: { write: message => logger.info(message.trim()) } }));

        // Parsing
        app.use(express.json({ limit: '10mb' }));
        app.use(express.urlencoded({ extended: true, limit: '10mb' }));
        app.use(cookieParser());

        // Configuration des sessions avec Redis
        app.use(session({
            store: new RedisStore({ client: redisClient }),
            secret: process.env.SESSION_SECRET,
            resave: false,
            saveUninitialized: false,
            cookie: {
                secure: process.env.NODE_ENV === 'production',
                httpOnly: true,
                maxAge: 24 * 60 * 60 * 1000, // 24 heures
                sameSite: process.env.NODE_ENV === 'production' ? 'strict' : 'lax'
            },
            name: 'todoapp.sid'
        }));

        // Initialisation de Passport
        app.use(passport.initialize());
        app.use(passport.session());

        // Rate limiting global
        const generalLimiter = rateLimit({
            windowMs: parseInt(process.env.RATE_LIMIT_WINDOW) || 15 * 60 * 1000,
            max: parseInt(process.env.RATE_LIMIT_MAX) || 100,
            message: {
                error: 'Trop de requêtes, veuillez réessayer plus tard.',
                retryAfter: Math.ceil((parseInt(process.env.RATE_LIMIT_WINDOW) || 15 * 60 * 1000) / 1000)
            },
            standardHeaders: true,
            legacyHeaders: false,
            skip: (req) => {
                // Skip rate limiting pour les health checks
                return req.path === '/health' || req.path === '/api/health';
            }
        });

        app.use(generalLimiter);

        // Rate limiting strict pour l'authentification
        const authLimiter = rateLimit({
            windowMs: 15 * 60 * 1000, // 15 minutes
            max: 5, // 5 tentatives par IP
            message: {
                error: 'Trop de tentatives de connexion, veuillez réessayer dans 15 minutes.',
                retryAfter: 900
            },
            standardHeaders: true,
            legacyHeaders: false,
            skipSuccessfulRequests: true
        });

        // Health check
        app.get('/health', (req, res) => {
            res.status(200).json({
                status: 'OK',
                timestamp: new Date().toISOString(),
                environment: process.env.NODE_ENV,
                uptime: process.uptime()
            });
        });

        // Routes API
        app.use('/api/auth', authLimiter, authRoutes);
        app.use('/api/tasks', authMiddleware.authenticate, taskRoutes);
        app.use('/api/users', authMiddleware.authenticate, userRoutes);
        app.use('/api/categories', authMiddleware.authenticate, categoryRoutes);

        // Route de test (à supprimer en production)
        app.get('/api/test', authMiddleware.authenticate, (req, res) => {
            res.json({
                message: 'API fonctionnelle',
                user: req.user,
                timestamp: new Date().toISOString()
            });
        });

        // Gestion des routes non trouvées
        app.use('*', (req, res) => {
            logger.warn(`Route non trouvée: ${req.method} ${req.originalUrl} - IP: ${req.ip}`);
            res.status(404).json({
                error: 'Route non trouvée',
                path: req.originalUrl,
                method: req.method
            });
        });

        // Middleware de gestion d'erreurs
        app.use(errorHandler);

        // Démarrage du serveur
        const server = app.listen(PORT, '0.0.0.0', () => {
            logger.info(`Serveur démarré sur le port ${PORT} en mode ${process.env.NODE_ENV}`);
            logger.info(`Connexions autorisées depuis: ${process.env.FRONTEND_URL}`);
        });

        // Gestion des signaux de fermeture
        const gracefulShutdown = (signal) => {
            logger.info(`Signal ${signal} reçu, arrêt en cours...`);
            server.close(async () => {
                try {
                    if (redisClient) {
                        await redisClient.quit();
                        logger.info('Redis déconnecté');
                    }
                    logger.info('Serveur arrêté proprement');
                    process.exit(0);
                } catch (error) {
                    logger.error('Erreur lors de l\'arrêt:', error);
                    process.exit(1);
                }
            });
        };

        process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
        process.on('SIGINT', () => gracefulShutdown('SIGINT'));

        // Gestion des erreurs non capturées
        process.on('uncaughtException', (error) => {
            logger.error('Exception non capturée:', error);
            process.exit(1);
        });

        process.on('unhandledRejection', (reason, promise) => {
            logger.error('Promesse rejetée non gérée:', { reason, promise });
            process.exit(1);
        });

    } catch (error) {
        logger.error('Erreur lors de l\'initialisation:', error);
        process.exit(1);
    }
}

// Initialisation de l'application
initializeApp();

module.exports = app;