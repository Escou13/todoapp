const winston = require('winston');
const path = require('path');

// Configuration des niveaux de log personnalisés
const customLevels = {
    levels: {
        error: 0,
        warn: 1,
        info: 2,
        http: 3,
        debug: 4
    },
    colors: {
        error: 'red',
        warn: 'yellow',
        info: 'green',
        http: 'magenta',
        debug: 'blue'
    }
};

// Ajouter les couleurs personnalisées
winston.addColors(customLevels.colors);

// Format personnalisé pour les logs
const customFormat = winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.errors({ stack: true }),
    winston.format.json(),
    winston.format.prettyPrint()
);

// Format pour la console en développement
const consoleFormat = winston.format.combine(
    winston.format.colorize({ all: true }),
    winston.format.timestamp({ format: 'HH:mm:ss' }),
    winston.format.printf(({ timestamp, level, message, ...meta }) => {
        let logMessage = `${timestamp} [${level}]: ${message}`;
        
        // Ajouter les métadonnées si présentes
        if (Object.keys(meta).length > 0) {
            logMessage += '\n' + JSON.stringify(meta, null, 2);
        }
        
        return logMessage;
    })
);

// Configuration des transports
const transports = [];

// Console (toujours active)
transports.push(
    new winston.transports.Console({
        format: process.env.NODE_ENV === 'production' ? customFormat : consoleFormat,
        level: process.env.NODE_ENV === 'production' ? 'info' : 'debug'
    })
);

// Fichiers de logs (production uniquement ou si LOG_TO_FILE=true)
if (process.env.NODE_ENV === 'production' || process.env.LOG_TO_FILE === 'true') {
    // Créer le dossier logs s'il n'existe pas
    const logsDir = path.join(__dirname, '..', 'logs');
    
    // Log général
    transports.push(
        new winston.transports.File({
            filename: path.join(logsDir, 'app.log'),
            format: customFormat,
            maxsize: 10485760, // 10MB
            maxFiles: 5,
            level: 'info'
        })
    );
    
    // Log des erreurs uniquement
    transports.push(
        new winston.transports.File({
            filename: path.join(logsDir, 'error.log'),
            format: customFormat,
            maxsize: 10485760, // 10MB
            maxFiles: 5,
            level: 'error'
        })
    );
    
    // Log de sécurité
    transports.push(
        new winston.transports.File({
            filename: path.join(logsDir, 'security.log'),
            format: customFormat,
            maxsize: 10485760, // 10MB
            maxFiles: 10,
            level: 'warn'
        })
    );
}

// Création du logger
const logger = winston.createLogger({
    levels: customLevels.levels,
    format: customFormat,
    transports,
    exitOnError: false,
    
    // Gestion des rejections et exceptions non capturées
    exceptionHandlers: [
        new winston.transports.Console({
            format: consoleFormat
        })
    ],
    
    rejectionHandlers: [
        new winston.transports.Console({
            format: consoleFormat
        })
    ]
});

// Ajouter les handlers de fichier pour les exceptions en production
if (process.env.NODE_ENV === 'production' || process.env.LOG_TO_FILE === 'true') {
    const logsDir = path.join(__dirname, '..', 'logs');
    
    logger.exceptions.handle(
        new winston.transports.File({
            filename: path.join(logsDir, 'exceptions.log'),
            format: customFormat,
            maxsize: 10485760,
            maxFiles: 5
        })
    );
    
    logger.rejections.handle(
        new winston.transports.File({
            filename: path.join(logsDir, 'rejections.log'),
            format: customFormat,
            maxsize: 10485760,
            maxFiles: 5
        })
    );
}

// Méthodes de logging spécialisées
logger.security = (message, meta = {}) => {
    logger.warn(message, { 
        type: 'SECURITY',
        timestamp: new Date().toISOString(),
        ...meta 
    });
};

logger.auth = (message, meta = {}) => {
    logger.info(message, { 
        type: 'AUTH',
        timestamp: new Date().toISOString(),
        ...meta 
    });
};

logger.performance = (message, meta = {}) => {
    logger.info(message, { 
        type: 'PERFORMANCE',
        timestamp: new Date().toISOString(),
        ...meta 
    });
};

logger.database = (message, meta = {}) => {
    logger.debug(message, { 
        type: 'DATABASE',
        timestamp: new Date().toISOString(),
        ...meta 
    });
};

logger.api = (message, meta = {}) => {
    logger.http(message, { 
        type: 'API',
        timestamp: new Date().toISOString(),
        ...meta 
    });
};

// Fonction pour logger les requêtes HTTP
logger.logRequest = (req, res, responseTime) => {
    const logData = {
        method: req.method,
        url: req.originalUrl,
        ip: req.ip,
        userAgent: req.get('User-Agent'),
        responseTime: `${responseTime}ms`,
        statusCode: res.statusCode,
        contentLength: res.get('Content-Length'),
        userId: req.user ? req.user.id : null
    };
    
    if (res.statusCode >= 400) {
        logger.warn('HTTP Request Error', logData);
    } else {
        logger.http('HTTP Request', logData);
    }
};

// Fonction pour logger les erreurs avec contexte
logger.logError = (error, context = {}) => {
    const errorData = {
        message: error.message,
        stack: error.stack,
        name: error.name,
        code: error.code,
        ...context
    };
    
    logger.error('Application Error', errorData);
};

// Fonction pour logger les métriques de performance
logger.logMetrics = (metrics) => {
    logger.performance('Application Metrics', {
        ...metrics,
        memoryUsage: process.memoryUsage(),
        uptime: process.uptime()
    });
};

// Stream pour Morgan (logging HTTP)
logger.stream = {
    write: (message) => {
        logger.http(message.trim());
    }
};

module.exports = logger;