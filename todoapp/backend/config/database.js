const { Pool } = require('pg');
const Redis = require('redis');
const logger = require('./logger');

// Configuration PostgreSQL
const dbConfig = {
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 5432,
    database: process.env.DB_NAME || 'todoapp',
    user: process.env.DB_USER || 'todouser',
    password: process.env.DB_PASSWORD,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
    max: 20, // Maximum de connexions dans le pool
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
    maxUses: 7500 // Nombre maximum d'utilisations par connexion
};

// Pool de connexions PostgreSQL
const pool = new Pool(dbConfig);

// Configuration Redis
const redisConfig = {
    host: process.env.REDIS_HOST || 'redis',
    port: process.env.REDIS_PORT || 6379,
    password: process.env.REDIS_PASSWORD,
    db: 0,
    retryDelayOnFailover: 100,
    enableReadyCheck: false,
    maxRetriesPerRequest: null,
    lazyConnect: true
};

let redisClient = null;

// Connexion à PostgreSQL
async function connectDB() {
    try {
        // Test de la connexion
        const client = await pool.connect();
        const result = await client.query('SELECT NOW()');
        client.release();
        
        logger.info(`PostgreSQL connecté à ${dbConfig.host}:${dbConfig.port}/${dbConfig.database}`);
        logger.info(`Timestamp serveur: ${result.rows[0].now}`);
        
        return pool;
    } catch (error) {
        logger.error('Erreur de connexion PostgreSQL:', error);
        throw error;
    }
}

// Connexion à Redis
async function connectRedis() {
    try {
        redisClient = Redis.createClient(redisConfig);
        
        redisClient.on('error', (err) => {
            logger.error('Erreur Redis:', err);
        });
        
        redisClient.on('connect', () => {
            logger.info('Redis connecté');
        });
        
        redisClient.on('ready', () => {
            logger.info('Redis prêt');
        });
        
        redisClient.on('end', () => {
            logger.info('Redis déconnecté');
        });
        
        redisClient.on('reconnecting', () => {
            logger.info('Redis reconnexion...');
        });
        
        await redisClient.connect();
        
        // Test de la connexion
        await redisClient.ping();
        logger.info(`Redis connecté à ${redisConfig.host}:${redisConfig.port}`);
        
        return redisClient;
    } catch (error) {
        logger.error('Erreur de connexion Redis:', error);
        throw error;
    }
}

// Utilitaires pour les requêtes
const db = {
    // Exécuter une requête
    async query(text, params) {
        const start = Date.now();
        try {
            const result = await pool.query(text, params);
            const duration = Date.now() - start;
            
            if (duration > 1000) {
                logger.warn(`Requête lente (${duration}ms): ${text.substring(0, 100)}...`);
            }
            
            return result;
        } catch (error) {
            logger.error('Erreur de requête:', { text, params, error: error.message });
            throw error;
        }
    },
    
    // Transaction
    async transaction(callback) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const result = await callback(client);
            await client.query('COMMIT');
            return result;
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    },
    
    // Recherche paginée
    async findWithPagination(table, conditions = {}, options = {}) {
        const {
            page = 1,
            limit = 20,
            orderBy = 'created_at',
            orderDirection = 'DESC',
            select = '*'
        } = options;
        
        const offset = (page - 1) * limit;
        const whereClause = Object.keys(conditions).length > 0 
            ? 'WHERE ' + Object.keys(conditions).map((key, index) => `${key} = $${index + 1}`).join(' AND ')
            : '';
        
        const values = Object.values(conditions);
        
        // Requête pour les données
        const dataQuery = `
            SELECT ${select}
            FROM ${table}
            ${whereClause}
            ORDER BY ${orderBy} ${orderDirection}
            LIMIT $${values.length + 1} OFFSET $${values.length + 2}
        `;
        
        // Requête pour le total
        const countQuery = `
            SELECT COUNT(*) as total
            FROM ${table}
            ${whereClause}
        `;
        
        const [dataResult, countResult] = await Promise.all([
            this.query(dataQuery, [...values, limit, offset]),
            this.query(countQuery, values)
        ]);
        
        const total = parseInt(countResult.rows[0].total);
        const totalPages = Math.ceil(total / limit);
        
        return {
            data: dataResult.rows,
            pagination: {
                page,
                limit,
                total,
                totalPages,
                hasNextPage: page < totalPages,
                hasPrevPage: page > 1
            }
        };
    },
    
    // Insertion avec retour
    async insertAndReturn(table, data) {
        const keys = Object.keys(data);
        const values = Object.values(data);
        const placeholders = keys.map((_, index) => `$${index + 1}`).join(', ');
        const columns = keys.join(', ');
        
        const query = `
            INSERT INTO ${table} (${columns})
            VALUES (${placeholders})
            RETURNING *
        `;
        
        const result = await this.query(query, values);
        return result.rows[0];
    },
    
    // Mise à jour avec retour
    async updateAndReturn(table, data, conditions) {
        const dataKeys = Object.keys(data);
        const dataValues = Object.values(data);
        const conditionKeys = Object.keys(conditions);
        const conditionValues = Object.values(conditions);
        
        const setClause = dataKeys.map((key, index) => `${key} = $${index + 1}`).join(', ');
        const whereClause = conditionKeys.map((key, index) => `${key} = $${dataValues.length + index + 1}`).join(' AND ');
        
        const query = `
            UPDATE ${table}
            SET ${setClause}
            WHERE ${whereClause}
            RETURNING *
        `;
        
        const result = await this.query(query, [...dataValues, ...conditionValues]);
        return result.rows[0];
    }
};

// Cache Redis
const cache = {
    // Définir une valeur avec expiration
    async set(key, value, expirationSeconds = 3600) {
        if (!redisClient) return false;
        try {
            const serialized = JSON.stringify(value);
            await redisClient.setEx(key, expirationSeconds, serialized);
            return true;
        } catch (error) {
            logger.error('Erreur cache SET:', error);
            return false;
        }
    },
    
    // Récupérer une valeur
    async get(key) {
        if (!redisClient) return null;
        try {
            const value = await redisClient.get(key);
            return value ? JSON.parse(value) : null;
        } catch (error) {
            logger.error('Erreur cache GET:', error);
            return null;
        }
    },
    
    // Supprimer une valeur
    async del(key) {
        if (!redisClient) return false;
        try {
            await redisClient.del(key);
            return true;
        } catch (error) {
            logger.error('Erreur cache DEL:', error);
            return false;
        }
    },
    
    // Vérifier l'existence d'une clé
    async exists(key) {
        if (!redisClient) return false;
        try {
            const result = await redisClient.exists(key);
            return result === 1;
        } catch (error) {
            logger.error('Erreur cache EXISTS:', error);
            return false;
        }
    },
    
    // Incrémenter une valeur
    async incr(key, expiration = 3600) {
        if (!redisClient) return 0;
        try {
            const result = await redisClient.incr(key);
            if (result === 1) {
                await redisClient.expire(key, expiration);
            }
            return result;
        } catch (error) {
            logger.error('Erreur cache INCR:', error);
            return 0;
        }
    }
};

// Nettoyage périodique des données expirées
async function cleanupExpiredData() {
    try {
        // Nettoyer les sessions expirées
        await db.query('DELETE FROM user_sessions WHERE expires_at < CURRENT_TIMESTAMP');
        
        // Nettoyer les tentatives de connexion anciennes
        await db.query('DELETE FROM login_attempts WHERE attempted_at < CURRENT_TIMESTAMP - INTERVAL \'7 days\'');
        
        // Nettoyer les tokens de réinitialisation expirés
        await db.query('UPDATE users SET reset_token = NULL, reset_token_expires = NULL WHERE reset_token_expires < CURRENT_TIMESTAMP');
        
        logger.info('Nettoyage des données expirées effectué');
    } catch (error) {
        logger.error('Erreur lors du nettoyage:', error);
    }
}

// Programmation du nettoyage toutes les heures
setInterval(cleanupExpiredData, 60 * 60 * 1000);

module.exports = {
    connectDB,
    connectRedis,
    db,
    cache,
    pool,
    redisClient: () => redisClient
};