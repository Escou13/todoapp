const express = require('express');
const { body, validationResult, query } = require('express-validator');
const { db, cache } = require('../config/database');
const logger = require('../config/logger');

const router = express.Router();

// Validation des données de tâche
const taskValidation = [
    body('title')
        .trim()
        .isLength({ min: 1, max: 500 })
        .withMessage('Le titre est requis (max 500 caractères)'),
    body('description')
        .optional()
        .trim()
        .isLength({ max: 2000 })
        .withMessage('Description trop longue (max 2000 caractères)'),
    body('category')
        .trim()
        .isLength({ min: 1, max: 50 })
        .withMessage('Catégorie requise'),
    body('priority')
        .optional()
        .isInt({ min: 1, max: 4 })
        .withMessage('Priorité invalide (1-4)'),
    body('deadline')
        .optional()
        .isISO8601()
        .withMessage('Date limite invalide'),
    body('color')
        .optional()
        .matches(/^#[0-9A-F]{6}$/i)
        .withMessage('Couleur invalide (format hex requis)')
];

const updateTaskValidation = [
    body('title')
        .optional()
        .trim()
        .isLength({ min: 1, max: 500 })
        .withMessage('Le titre doit contenir 1-500 caractères'),
    body('description')
        .optional()
        .trim()
        .isLength({ max: 2000 })
        .withMessage('Description trop longue (max 2000 caractères)'),
    body('category')
        .optional()
        .trim()
        .isLength({ min: 1, max: 50 })
        .withMessage('Catégorie invalide'),
    body('priority')
        .optional()
        .isInt({ min: 1, max: 4 })
        .withMessage('Priorité invalide (1-4)'),
    body('deadline')
        .optional()
        .custom((value) => {
            if (value === null || value === '') return true;
            if (!new Date(value).getTime()) {
                throw new Error('Date limite invalide');
            }
            return true;
        }),
    body('is_completed')
        .optional()
        .isBoolean()
        .withMessage('Statut de completion invalide'),
    body('color')
        .optional()
        .matches(/^#[0-9A-F]{6}$/i)
        .withMessage('Couleur invalide (format hex requis)')
];

// Récupérer toutes les tâches de l'utilisateur avec pagination et filtres
router.get('/', async (req, res) => {
    try {
        const userId = req.user.id;
        const {
            page = 1,
            limit = 20,
            category,
            completed,
            priority,
            search,
            sortBy = 'created_at',
            sortOrder = 'DESC',
            deadline_filter
        } = req.query;

        // Validation des paramètres
        const validSortFields = ['created_at', 'updated_at', 'title', 'deadline', 'priority'];
        const validSortOrders = ['ASC', 'DESC'];
        
        if (!validSortFields.includes(sortBy)) {
            return res.status(400).json({
                error: 'Champ de tri invalide'
            });
        }
        
        if (!validSortOrders.includes(sortOrder.toUpperCase())) {
            return res.status(400).json({
                error: 'Ordre de tri invalide'
            });
        }

        // Construction de la requête avec filtres
        let whereConditions = ['user_id = $1'];
        let queryParams = [userId];
        let paramIndex = 2;

        if (category) {
            whereConditions.push(`category = $${paramIndex}`);
            queryParams.push(category);
            paramIndex++;
        }

        if (completed !== undefined) {
            whereConditions.push(`is_completed = $${paramIndex}`);
            queryParams.push(completed === 'true');
            paramIndex++;
        }

        if (priority) {
            whereConditions.push(`priority = $${paramIndex}`);
            queryParams.push(parseInt(priority));
            paramIndex++;
        }

        if (search) {
            whereConditions.push(`(title ILIKE $${paramIndex} OR description ILIKE $${paramIndex})`);
            queryParams.push(`%${search}%`);
            paramIndex++;
        }

        if (deadline_filter) {
            switch (deadline_filter) {
                case 'today':
                    whereConditions.push('deadline = CURRENT_DATE');
                    break;
                case 'week':
                    whereConditions.push('deadline BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL \'7 days\'');
                    break;
                case 'overdue':
                    whereConditions.push('deadline < CURRENT_DATE AND is_completed = FALSE');
                    break;
                case 'no_deadline':
                    whereConditions.push('deadline IS NULL');
                    break;
            }
        }

        const whereClause = whereConditions.join(' AND ');
        const offset = (parseInt(page) - 1) * parseInt(limit);

        // Requête principale avec pagination
        const tasksQuery = `
            SELECT 
                id, title, description, category, priority, 
                is_completed, deadline, color, position,
                created_at, updated_at, completed_at
            FROM tasks
            WHERE ${whereClause}
            ORDER BY ${sortBy} ${sortOrder}
            LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
        `;

        // Requête pour le total
        const countQuery = `
            SELECT COUNT(*) as total
            FROM tasks
            WHERE ${whereClause}
        `;

        const [tasksResult, countResult] = await Promise.all([
            db.query(tasksQuery, [...queryParams, parseInt(limit), offset]),
            db.query(countQuery, queryParams)
        ]);

        const total = parseInt(countResult.rows[0].total);
        const totalPages = Math.ceil(total / parseInt(limit));

        // Statistiques rapides
        const statsQuery = `
            SELECT 
                COUNT(*) as total_tasks,
                COUNT(CASE WHEN is_completed = TRUE THEN 1 END) as completed_tasks,
                COUNT(CASE WHEN is_completed = FALSE THEN 1 END) as pending_tasks,
                COUNT(CASE WHEN priority = 4 AND is_completed = FALSE THEN 1 END) as urgent_tasks,
                COUNT(CASE WHEN deadline < CURRENT_DATE AND is_completed = FALSE THEN 1 END) as overdue_tasks
            FROM tasks
            WHERE user_id = $1
        `;

        const statsResult = await db.query(statsQuery, [userId]);

        logger.api('Tâches récupérées', {
            userId,
            total,
            page: parseInt(page),
            filters: { category, completed, priority, search }
        });

        res.json({
            tasks: tasksResult.rows,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total,
                totalPages,
                hasNextPage: parseInt(page) < totalPages,
                hasPrevPage: parseInt(page) > 1
            },
            stats: statsResult.rows[0]
        });

    } catch (error) {
        logger.error('Erreur lors de la récupération des tâches:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Récupérer une tâche spécifique
router.get('/:taskId', async (req, res) => {
    try {
        const { taskId } = req.params;
        const userId = req.user.id;

        const result = await db.query(`
            SELECT 
                id, title, description, category, priority, 
                is_completed, deadline, color, position,
                created_at, updated_at, completed_at
            FROM tasks
            WHERE id = $1 AND user_id = $2
        `, [taskId, userId]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                error: 'Tâche non trouvée'
            });
        }

        res.json({
            task: result.rows[0]
        });

    } catch (error) {
        logger.error('Erreur lors de la récupération de la tâche:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Créer une nouvelle tâche
router.post('/', taskValidation, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({
                error: 'Données invalides',
                details: errors.array()
            });
        }

        const userId = req.user.id;
        const {
            title,
            description,
            category,
            priority = 1,
            deadline,
            color = '#6366f1'
        } = req.body;

        // Vérifier que la catégorie appartient à l'utilisateur
        const categoryCheck = await db.query(
            'SELECT id FROM categories WHERE user_id = $1 AND name = $2',
            [userId, category]
        );

        if (categoryCheck.rows.length === 0) {
            return res.status(400).json({
                error: 'Catégorie invalide'
            });
        }

        // Obtenir la position suivante
        const positionResult = await db.query(
            'SELECT COALESCE(MAX(position), 0) + 1 as next_position FROM tasks WHERE user_id = $1',
            [userId]
        );
        const position = positionResult.rows[0].next_position;

        // Créer la tâche
        const newTask = await db.insertAndReturn('tasks', {
            user_id: userId,
            title,
            description: description || null,
            category,
            priority,
            deadline: deadline || null,
            color,
            position
        });

        // Invalider le cache des statistiques
        await cache.del(`user_stats:${userId}`);

        logger.api('Tâche créée', {
            userId,
            taskId: newTask.id,
            category,
            priority
        });

        res.status(201).json({
            message: 'Tâche créée avec succès',
            task: newTask
        });

    } catch (error) {
        logger.error('Erreur lors de la création de la tâche:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Mettre à jour une tâche
router.put('/:taskId', updateTaskValidation, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({
                error: 'Données invalides',
                details: errors.array()
            });
        }

        const { taskId } = req.params;
        const userId = req.user.id;

        // Vérifier que la tâche appartient à l'utilisateur
        const existingTask = await db.query(
            'SELECT * FROM tasks WHERE id = $1 AND user_id = $2',
            [taskId, userId]
        );

        if (existingTask.rows.length === 0) {
            return res.status(404).json({
                error: 'Tâche non trouvée'
            });
        }

        const currentTask = existingTask.rows[0];
        const updates = {};

        // Préparer les mises à jour
        const allowedFields = [
            'title', 'description', 'category', 'priority', 
            'deadline', 'color', 'is_completed'
        ];

        for (const field of allowedFields) {
            if (req.body.hasOwnProperty(field)) {
                updates[field] = req.body[field];
            }
        }

        // Si la tâche est marquée comme complétée, ajouter la date de completion
        if (updates.is_completed === true && !currentTask.is_completed) {
            updates.completed_at = new Date();
        } else if (updates.is_completed === false && currentTask.is_completed) {
            updates.completed_at = null;
        }

        // Vérifier la catégorie si elle est modifiée
        if (updates.category && updates.category !== currentTask.category) {
            const categoryCheck = await db.query(
                'SELECT id FROM categories WHERE user_id = $1 AND name = $2',
                [userId, updates.category]
            );

            if (categoryCheck.rows.length === 0) {
                return res.status(400).json({
                    error: 'Catégorie invalide'
                });
            }
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                error: 'Aucune donnée à mettre à jour'
            });
        }

        // Effectuer la mise à jour
        const updatedTask = await db.updateAndReturn('tasks', updates, { id: taskId });

        // Invalider le cache
        await cache.del(`user_stats:${userId}`);

        logger.api('Tâche mise à jour', {
            userId,
            taskId,
            updates: Object.keys(updates)
        });

        res.json({
            message: 'Tâche mise à jour avec succès',
            task: updatedTask
        });

    } catch (error) {
        logger.error('Erreur lors de la mise à jour de la tâche:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Mettre à jour l'ordre des tâches (drag & drop)
router.put('/reorder', async (req, res) => {
    try {
        const { taskIds } = req.body;
        const userId = req.user.id;

        if (!Array.isArray(taskIds) || taskIds.length === 0) {
            return res.status(400).json({
                error: 'Liste des IDs de tâches requise'
            });
        }

        // Transaction pour mettre à jour les positions
        await db.transaction(async (client) => {
            for (let i = 0; i < taskIds.length; i++) {
                await client.query(
                    'UPDATE tasks SET position = $1 WHERE id = $2 AND user_id = $3',
                    [i + 1, taskIds[i], userId]
                );
            }
        });

        logger.api('Ordre des tâches mis à jour', {
            userId,
            taskCount: taskIds.length
        });

        res.json({
            message: 'Ordre des tâches mis à jour'
        });

    } catch (error) {
        logger.error('Erreur lors de la réorganisation des tâches:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Supprimer une tâche
router.delete('/:taskId', async (req, res) => {
    try {
        const { taskId } = req.params;
        const userId = req.user.id;

        // Vérifier que la tâche appartient à l'utilisateur
        const result = await db.query(
            'DELETE FROM tasks WHERE id = $1 AND user_id = $2 RETURNING *',
            [taskId, userId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                error: 'Tâche non trouvée'
            });
        }

        // Invalider le cache
        await cache.del(`user_stats:${userId}`);

        logger.api('Tâche supprimée', {
            userId,
            taskId,
            taskTitle: result.rows[0].title
        });

        res.json({
            message: 'Tâche supprimée avec succès'
        });

    } catch (error) {
        logger.error('Erreur lors de la suppression de la tâche:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Supprimer plusieurs tâches
router.delete('/', async (req, res) => {
    try {
        const { taskIds } = req.body;
        const userId = req.user.id;

        if (!Array.isArray(taskIds) || taskIds.length === 0) {
            return res.status(400).json({
                error: 'Liste des IDs de tâches requise'
            });
        }

        const placeholders = taskIds.map((_, index) => `$${index + 2}`).join(',');
        const result = await db.query(
            `DELETE FROM tasks WHERE user_id = $1 AND id IN (${placeholders}) RETURNING id, title`,
            [userId, ...taskIds]
        );

        // Invalider le cache
        await cache.del(`user_stats:${userId}`);

        logger.api('Tâches supprimées en lot', {
            userId,
            count: result.rows.length,
            requestedCount: taskIds.length
        });

        res.json({
            message: `${result.rows.length} tâche(s) supprimée(s)`,
            deletedTasks: result.rows
        });

    } catch (error) {
        logger.error('Erreur lors de la suppression en lot:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Marquer plusieurs tâches comme complétées/non complétées
router.patch('/bulk-complete', async (req, res) => {
    try {
        const { taskIds, completed = true } = req.body;
        const userId = req.user.id;

        if (!Array.isArray(taskIds) || taskIds.length === 0) {
            return res.status(400).json({
                error: 'Liste des IDs de tâches requise'
            });
        }

        const placeholders = taskIds.map((_, index) => `$${index + 3}`).join(',');
        const completedAt = completed ? 'CURRENT_TIMESTAMP' : 'NULL';
        
        const result = await db.query(`
            UPDATE tasks 
            SET is_completed = $1, completed_at = ${completedAt}
            WHERE user_id = $2 AND id IN (${placeholders})
            RETURNING id, title, is_completed
        `, [completed, userId, ...taskIds]);

        // Invalider le cache
        await cache.del(`user_stats:${userId}`);

        logger.api('Tâches mises à jour en lot', {
            userId,
            action: completed ? 'completed' : 'uncompleted',
            count: result.rows.length
        });

        res.json({
            message: `${result.rows.length} tâche(s) ${completed ? 'complétée(s)' : 'rouverte(s)'}`,
            updatedTasks: result.rows
        });

    } catch (error) {
        logger.error('Erreur lors de la mise à jour en lot:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Récupérer les statistiques des tâches
router.get('/stats/summary', async (req, res) => {
    try {
        const userId = req.user.id;

        // Vérifier le cache d'abord
        const cachedStats = await cache.get(`user_stats:${userId}`);
        if (cachedStats) {
            return res.json({ stats: cachedStats });
        }

        // Statistiques générales
        const generalStats = await db.query(`
            SELECT 
                COUNT(*) as total_tasks,
                COUNT(CASE WHEN is_completed = TRUE THEN 1 END) as completed_tasks,
                COUNT(CASE WHEN is_completed = FALSE THEN 1 END) as pending_tasks,
                COUNT(CASE WHEN priority = 4 AND is_completed = FALSE THEN 1 END) as urgent_tasks,
                COUNT(CASE WHEN deadline < CURRENT_DATE AND is_completed = FALSE THEN 1 END) as overdue_tasks,
                COUNT(CASE WHEN deadline = CURRENT_DATE AND is_completed = FALSE THEN 1 END) as due_today
            FROM tasks
            WHERE user_id = $1
        `, [userId]);

        // Statistiques par catégorie
        const categoryStats = await db.query(`
            SELECT 
                category,
                COUNT(*) as total,
                COUNT(CASE WHEN is_completed = TRUE THEN 1 END) as completed
            FROM tasks
            WHERE user_id = $1
            GROUP BY category
            ORDER BY total DESC
        `, [userId]);

        // Statistiques de productivité (derniers 7 jours)
        const productivityStats = await db.query(`
            SELECT 
                DATE(completed_at) as date,
                COUNT(*) as completed_count
            FROM tasks
            WHERE user_id = $1 
              AND completed_at >= CURRENT_DATE - INTERVAL '7 days'
              AND completed_at < CURRENT_DATE + INTERVAL '1 day'
            GROUP BY DATE(completed_at)
            ORDER BY date
        `, [userId]);

        const stats = {
            general: generalStats.rows[0],
            byCategory: categoryStats.rows,
            productivity: productivityStats.rows
        };

        // Mettre en cache pour 5 minutes
        await cache.set(`user_stats:${userId}`, stats, 300);

        logger.api('Statistiques récupérées', { userId });

        res.json({ stats });

    } catch (error) {
        logger.error('Erreur lors de la récupération des statistiques:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

// Export des tâches
router.get('/export/json', async (req, res) => {
    try {
        const userId = req.user.id;

        const result = await db.query(`
            SELECT 
                title, description, category, priority, 
                is_completed, deadline, color,
                created_at, updated_at, completed_at
            FROM tasks
            WHERE user_id = $1
            ORDER BY created_at
        `, [userId]);

        logger.api('Export des tâches', {
            userId,
            count: result.rows.length,
            format: 'json'
        });

        res.setHeader('Content-Disposition', 'attachment; filename=mes-taches.json');
        res.setHeader('Content-Type', 'application/json');
        res.json({
            exportDate: new Date().toISOString(),
            taskCount: result.rows.length,
            tasks: result.rows
        });

    } catch (error) {
        logger.error('Erreur lors de l\'export:', error);
        res.status(500).json({
            error: 'Erreur interne du serveur'
        });
    }
});

module.exports = router;