const logger = require('../config/logger');

// Types d'erreurs personnalisées
class AppError extends Error {
    constructor(message, statusCode, code = null) {
        super(message);
        this.statusCode = statusCode;
        this.code = code;
        this.isOperational = true;
        
        Error.captureStackTrace(this, this.constructor);
    }
}

class ValidationError extends AppError {
    constructor(message, details = []) {
        super(message, 400, 'VALIDATION_ERROR');
        this.details = details;
    }
}

class AuthenticationError extends AppError {
    constructor(message = 'Authentification requise') {
        super(message, 401, 'AUTH_ERROR');
    }
}

class AuthorizationError extends AppError {
    constructor(message = 'Accès non autorisé') {
        super(message, 403, 'AUTHORIZATION_ERROR');
    }
}

class NotFoundError extends AppError {
    constructor(message = 'Ressource non trouvée') {
        super(message, 404, 'NOT_FOUND');
    }
}

class ConflictError extends AppError {
    constructor(message = 'Conflit avec l\'état actuel') {
        super(message, 409, 'CONFLICT');
    }
}

class RateLimitError extends AppError {
    constructor(message = 'Trop de requêtes') {
        super(message, 429, 'RATE_LIMIT');
    }
}

class DatabaseError extends AppError {
    constructor(message = 'Erreur de base de données') {
        super(message, 500, 'DATABASE_ERROR');
    }
}

// Gestion des erreurs spécifiques à PostgreSQL
function handleDatabaseError(error) {
    const { code, detail, constraint } = error;
    
    switch (code) {
        case '23505': // unique_violation
            return new ConflictError(
                'Cette ressource existe déjà',
                'UNIQUE_VIOLATION'
            );
            
        case '23503': // foreign_key_violation
            return new ValidationError(
                'Référence invalide vers une ressource inexistante',
                'FOREIGN_KEY_VIOLATION'
            );
            
        case '23514': // check_violation
            return new ValidationError(
                'Données invalides selon les contraintes',
                'CHECK_VIOLATION'
            );
            
        case '23502': // not_null_violation
            return new ValidationError(
                'Champ requis manquant',
                'NOT_NULL_VIOLATION'
            );
            
        case '42P01': // undefined_table
            return new DatabaseError('Table inexistante');
            
        case '42703': // undefined_column
            return new DatabaseError('Colonne inexistante');
            
        case '28P01': // invalid_password
            return new AuthenticationError('Informations d\'authentification invalides');
            
        case 'ECONNREFUSED':
            return new DatabaseError('Impossible de se connecter à la base de données');
            
        case 'ETIMEDOUT':
            return new DatabaseError('Timeout de connexion à la base de données');
            
        default:
            logger.error('Erreur de base de données non gérée:', {
                code,
                detail,
                constraint,
                message: error.message
            });
            return new DatabaseError('Erreur de base de données');
    }
}

// Gestion des erreurs JWT
function handleJWTError(error) {
    if (error.name === 'JsonWebTokenError') {
        return new AuthenticationError('Token invalide');
    }
    
    if (error.name === 'TokenExpiredError') {
        return new AuthenticationError('Token expiré');
    }
    
    if (error.name === 'NotBeforeError') {
        return new AuthenticationError('Token pas encore valide');
    }
    
    return new AuthenticationError('Erreur d\'authentification');
}

// Middleware de gestion d'erreurs globales
const errorHandler = (error, req, res, next) => {
    let err = { ...error };
    err.message = error.message;
    
    // Log de l'erreur avec contexte
    const errorContext = {
        url: req.originalUrl,
        method: req.method,
        ip: req.ip,
        userAgent: req.get('User-Agent'),
        userId: req.user ? req.user.id : null,
        body: req.method !== 'GET' ? req.body : undefined,
        params: req.params,
        query: req.query,
        timestamp: new Date().toISOString()
    };
    
    // Gestion des erreurs spécifiques
    if (error.code && error.code.startsWith('23')) {
        // Erreurs PostgreSQL
        err = handleDatabaseError(error);
    } else if (error.name && error.name.includes('JWT')) {
        // Erreurs JWT
        err = handleJWTError(error);
    } else if (error.name === 'ValidationError') {
        // Erreurs de validation mongoose/joi
        err = new ValidationError(
            'Données de validation invalides',
            error.details || error.errors
        );
    } else if (error.name === 'CastError') {
        // Erreurs de cast MongoDB/Mongoose
        err = new ValidationError('Format de données invalide');
    } else if (error.code === 'ENOENT') {
        // Fichier non trouvé
        err = new NotFoundError('Fichier non trouvé');
    } else if (error.code === 'EACCES') {
        // Permissions insuffisantes
        err = new AuthorizationError('Permissions insuffisantes');
    } else if (error.code === 'EMFILE' || error.code === 'ENFILE') {
        // Trop de fichiers ouverts
        err = new AppError('Ressources système insuffisantes', 503, 'SYSTEM_OVERLOAD');
    }
    
    // Si ce n'est pas une erreur opérationnelle, c'est probablement un bug
    if (!err.isOperational) {
        logger.error('Erreur non opérationnelle détectée:', {
            error: {
                name: error.name,
                message: error.message,
                stack: error.stack
            },
            context: errorContext
        });
        
        // En production, ne pas exposer les détails de l'erreur
        if (process.env.NODE_ENV === 'production') {
            err = new AppError('Erreur interne du serveur', 500, 'INTERNAL_ERROR');
        }
    } else {
        // Log des erreurs opérationnelles selon leur sévérité
        if (err.statusCode >= 500) {
            logger.error('Erreur serveur:', {
                error: {
                    name: err.name || error.name,
                    message: err.message,
                    code: err.code,
                    stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
                },
                context: errorContext
            });
        } else if (err.statusCode >= 400) {
            logger.warn('Erreur client:', {
                error: {
                    name: err.name || error.name,
                    message: err.message,
                    code: err.code
                },
                context: errorContext
            });
        }
    }
    
    // Réponse d'erreur structurée
    const errorResponse = {
        error: err.message,
        code: err.code || 'UNKNOWN_ERROR',
        timestamp: new Date().toISOString(),
        path: req.originalUrl
    };
    
    // Ajouter des détails en mode développement
    if (process.env.NODE_ENV === 'development') {
        errorResponse.stack = error.stack;
        if (err.details) {
            errorResponse.details = err.details;
        }
    }
    
    // Ajouter des détails spécifiques pour certains types d'erreurs
    if (err instanceof ValidationError && err.details) {
        errorResponse.details = err.details;
    }
    
    // Headers de sécurité pour les erreurs
    res.set({
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'X-XSS-Protection': '1; mode=block'
    });
    
    // Réponse finale
    res.status(err.statusCode || 500).json(errorResponse);
};

// Middleware pour les routes non trouvées
const notFoundHandler = (req, res, next) => {
    const error = new NotFoundError(`Route non trouvée: ${req.method} ${req.originalUrl}`);
    next(error);
};

// Middleware pour capturer les erreurs async
const asyncHandler = (fn) => {
    return (req, res, next) => {
        Promise.resolve(fn(req, res, next)).catch(next);
    };
};

// Fonction pour créer des erreurs personnalisées
const createError = (message, statusCode = 500, code = null) => {
    return new AppError(message, statusCode, code);
};

// Middleware de validation des paramètres d'URL
const validateParams = (schema) => {
    return (req, res, next) => {
        try {
            const { error, value } = schema.validate(req.params);
            
            if (error) {
                const details = error.details.map(detail => ({
                    field: detail.path.join('.'),
                    message: detail.message
                }));
                
                throw new ValidationError('Paramètres invalides', details);
            }
            
            req.params = value;
            next();
        } catch (err) {
            next(err);
        }
    };
};

// Middleware de validation du body
const validateBody = (schema) => {
    return (req, res, next) => {
        try {
            const { error, value } = schema.validate(req.body);
            
            if (error) {
                const details = error.details.map(detail => ({
                    field: detail.path.join('.'),
                    message: detail.message
                }));
                
                throw new ValidationError('Corps de requête invalide', details);
            }
            
            req.body = value;
            next();
        } catch (err) {
            next(err);
        }
    };
};

// Middleware de validation des query parameters
const validateQuery = (schema) => {
    return (req, res, next) => {
        try {
            const { error, value } = schema.validate(req.query);
            
            if (error) {
                const details = error.details.map(detail => ({
                    field: detail.path.join('.'),
                    message: detail.message
                }));
                
                throw new ValidationError('Paramètres de requête invalides', details);
            }
            
            req.query = value;
            next();
        } catch (err) {
            next(err);
        }
    };
};

module.exports = {
    errorHandler,
    notFoundHandler,
    asyncHandler,
    createError,
    validateParams,
    validateBody,
    validateQuery,
    // Classes d'erreurs exportées
    AppError,
    ValidationError,
    AuthenticationError,
    AuthorizationError,
    NotFoundError,
    ConflictError,
    RateLimitError,
    DatabaseError
};