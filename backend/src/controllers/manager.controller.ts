import { NextFunction, Request, Response } from 'express';
import { overtimeTemplateForUserId, withOvertimeRules } from '../services/overtimeTemplate.service';
import {
  getManagerWorkspace,
  ManagerError,
  nominateForRecognition,
  updateInterests,
  updateProfilePhoto,
  upsertFeedback,
  getFeedbackSnapshot,
} from '../services/manager.service';
import { shiftPolicyFor } from '../services/shift.service';

export async function managerWorkspace(req: Request, res: Response, next: NextFunction) {
  try {
    const workspace = await getManagerWorkspace(requireUserId(req), req.auth?.user);
    res.status(200).json({ success: true, ...workspace });
  } catch (error) {
    next(error);
  }
}

/** Feedback as it stands now — re-read while the app runs. */
export async function myFeedbackSnapshot(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, ...(await getFeedbackSnapshot(requireUserId(req), req.auth?.user)) });
  } catch (error) {
    next(error);
  }
}

/** The shift policy the signed-in employee is graded and bounded by. */
export async function myShiftPolicy(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = requireUserId(req);
    // The overtime fields are their overtime template's answer (on the shift template until 7 Dec 2026).
    const shift = withOvertimeRules(await shiftPolicyFor(userId), await overtimeTemplateForUserId(userId));
    res.status(200).json({ success: true, shift });
  } catch (error) {
    next(error);
  }
}

export async function updateMyProfilePhoto(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.file) throw new ManagerError(400, 'A photo file is required');
    const photoUrl = await updateProfilePhoto(requireUserId(req), {
      originalName: req.file.originalname,
      contentType: req.file.mimetype,
      size: req.file.size,
      bytes: req.file.buffer,
    });
    res.status(200).json({ success: true, photoUrl });
  } catch (error) {
    next(error);
  }
}

export async function updateMyInterests(req: Request, res: Response, next: NextFunction) {
  try {
    const interests = await updateInterests(requireUserId(req), req.body?.interests);
    res.status(200).json({ success: true, interests });
  } catch (error) {
    next(error);
  }
}

export async function saveManagerFeedback(req: Request, res: Response, next: NextFunction) {
  try {
    const feedback = await upsertFeedback(
      requireUserId(req),
      String(req.params.employeeUserId ?? ''),
      {
        status: String(req.body.status ?? ''),
        parameters: req.body.parameters,
        extra: req.body.extra == null ? undefined : String(req.body.extra),
        // Absent from an app that predates it: the live cycle, as before.
        period: req.body.period == null ? undefined : String(req.body.period),
      },
    );
    res.status(200).json({ success: true, feedback });
  } catch (error) {
    next(error);
  }
}

export async function saveRecognitionNomination(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const nomination = await nominateForRecognition(
      requireUserId(req),
      String(req.params.category ?? ''),
      String(req.body.employeeUserId ?? ''),
      req.body.reason == null ? undefined : String(req.body.reason),
    );
    res.status(200).json({ success: true, nomination });
  } catch (error) {
    next(error);
  }
}

function requireUserId(req: Request) {
  if (!req.auth?.userId) throw new ManagerError(401, 'Authentication required');
  return req.auth.userId;
}

