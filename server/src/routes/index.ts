import { Router } from 'express';
import { applicationsRouter } from './applications.routes.js';
import { authRouter } from './auth.routes.js';
import { companiesRouter } from './companies.routes.js';
import { conversationsRouter } from './conversations.routes.js';
import { healthRouter } from './health.routes.js';
import { jobsRouter } from './jobs.routes.js';
import { notificationsRouter } from './notifications.routes.js';
import { profilesRouter } from './profiles.routes.js';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRouter);
apiRouter.use('/profiles', profilesRouter);
apiRouter.use('/companies', companiesRouter);
apiRouter.use('/jobs', jobsRouter);
apiRouter.use('/applications', applicationsRouter);
apiRouter.use('/conversations', conversationsRouter);
apiRouter.use('/notifications', notificationsRouter);
