import { Router } from 'express';
import { authRouter } from './auth.routes.js';
import { companiesRouter } from './companies.routes.js';
import { healthRouter } from './health.routes.js';
import { profilesRouter } from './profiles.routes.js';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRouter);
apiRouter.use('/profiles', profilesRouter);
apiRouter.use('/companies', companiesRouter);
