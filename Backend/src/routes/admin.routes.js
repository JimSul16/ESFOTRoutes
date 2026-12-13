import { Router } from 'express';
import { getUsers, createUser, updateUser, toggleUserStatus, unlockUser, getUserProgress, deleteUserEnrollment, resetUserEnrollments } from '../controllers/admin.controller.js';
import { verifyToken, checkRoles } from '../middlewares/auth.middleware.js';

const router = Router();

router.use(verifyToken, checkRoles(['ADMIN']));

router.get('/users', getUsers);
router.post('/users', createUser);
router.put('/users/:id', updateUser);
// RR-004: resumen de avances de un usuario (vista admin).
router.get('/users/:id/progress', getUserProgress);
// Quita una o todas las rutas inscritas de un estudiante (modal de progreso).
router.delete('/users/:id/enrollments/:routeId', deleteUserEnrollment);
router.delete('/users/:id/enrollments', resetUserEnrollments);
router.patch('/users/:id/status', toggleUserStatus);
router.post('/unlock/:id', unlockUser);

export default router;