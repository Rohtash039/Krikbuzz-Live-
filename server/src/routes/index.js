// Where each group of routes is mounted. index.js serves these, and the API description is
// tested against them.
import { authRoutes } from './auth.js';
import { meRoutes } from './me.js';
import { leagueRoutes } from './leagues.js';
import { moderationRoutes } from './moderation.js';
import { adminRoutes } from './admin.js';
import { catalogueRoutes } from './catalogue.js';
import { matchRoutes } from './matches.js';

/** @type {[string, import('express').Router][]} */
export const MOUNTS = [
  ['/api/auth', authRoutes],
  ['/api/me', meRoutes],
  ['/api/leagues', leagueRoutes],
  ['/api/moderation', moderationRoutes],
  ['/api/admin', adminRoutes],
  ['/api', catalogueRoutes],
  ['/api/matches', matchRoutes],
];
