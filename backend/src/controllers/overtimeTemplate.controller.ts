import { NextFunction, Request, Response } from 'express';
import {
  assignOvertimeTemplate,
  createOvertimeTemplate,
  deleteOvertimeTemplate,
  listOvertimeTemplatePeople,
  listOvertimeTemplates,
  makeDefaultOvertimeTemplate,
  OvertimeTemplateError,
  updateOvertimeTemplate,
} from '../services/overtimeTemplate.service';

function requireUserId(req: Request): string {
  if (!req.auth?.userId) throw new OvertimeTemplateError(401, 'Authentication required');
  return req.auth.userId;
}

const handle = (fn: (req: Request) => Promise<object>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.status(200).json({ success: true, ...(await fn(req)) });
  } catch (error) {
    next(error);
  }
};

export const listOvertimeTemplatesHandler = handle(async (req) => ({ templates: await listOvertimeTemplates(requireUserId(req)) }));
export const listOvertimeTemplatePeopleHandler = handle(async (req) => ({ people: await listOvertimeTemplatePeople(requireUserId(req)) }));
export const createOvertimeTemplateHandler = handle(async (req) => ({ template: await createOvertimeTemplate(requireUserId(req), req.body ?? {}) }));
export const updateOvertimeTemplateHandler = handle(async (req) => ({ template: await updateOvertimeTemplate(requireUserId(req), String(req.params.code ?? ''), req.body ?? {}) }));
export const makeDefaultOvertimeTemplateHandler = handle(async (req) => ({ templates: await makeDefaultOvertimeTemplate(requireUserId(req), String(req.params.code ?? '')) }));
export const deleteOvertimeTemplateHandler = handle(async (req) => deleteOvertimeTemplate(requireUserId(req), String(req.params.code ?? '')));
export const assignOvertimeTemplateHandler = handle(async (req) => assignOvertimeTemplate(requireUserId(req), String(req.params.code ?? ''), req.body?.userIds));
