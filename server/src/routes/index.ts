import { Router } from 'express';
import { applicationsRouter } from './applications.routes.js';
import { authRouter } from './auth.routes.js';
import { candidatesRouter } from './candidates.routes.js';
import { companiesRouter } from './companies.routes.js';
import { conversationsRouter } from './conversations.routes.js';
import { healthRouter } from './health.routes.js';
import { invitationsRouter } from './invitations.routes.js';
import { jobsRouter } from './jobs.routes.js';
import { notificationsRouter } from './notifications.routes.js';
import { profilesRouter } from './profiles.routes.js';
import { resumesRouter } from './resumes.routes.js';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRouter);
apiRouter.use('/profiles', profilesRouter);
apiRouter.use('/resumes', resumesRouter);
apiRouter.use('/companies', companiesRouter);
apiRouter.use('/candidates', candidatesRouter);
apiRouter.use('/jobs', jobsRouter);
apiRouter.use('/applications', applicationsRouter);
apiRouter.use('/invitations', invitationsRouter);
apiRouter.use('/conversations', conversationsRouter);
apiRouter.use('/notifications', notificationsRouter);
