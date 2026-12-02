import { Router } from 'express';
import {
  createRegularization, handsFreeConsent, handsFreeEvent, listInbox, listMine, listTeamMemberAttendance, punch, punchCheck, punchLocations, updateDecision,
} from '../controllers/attendance.controller';
import { requireAuth } from '../middleware/auth.middleware';

export const attendanceRouter = Router();
attendanceRouter.use(requireAuth);
attendanceRouter.get('/mine', listMine);
attendanceRouter.get('/team/:employeeUserId', listTeamMemberAttendance);
attendanceRouter.post('/punch', punch);
attendanceRouter.post('/punch/check', punchCheck);
attendanceRouter.get('/punch-locations', punchLocations);
attendanceRouter.post('/hands-free', handsFreeEvent);
attendanceRouter.put('/hands-free/consent', handsFreeConsent);
attendanceRouter.post('/regularizations', createRegularization);
attendanceRouter.get('/regularizations/inbox', listInbox);
attendanceRouter.patch('/regularizations/:id/decision', updateDecision);
