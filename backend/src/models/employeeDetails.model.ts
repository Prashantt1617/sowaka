import type { CandidateProfile, EmergencyContact, PfNominee } from './lifecycle.model';

/** Documents and details on an employee's profile (services/employeeDetails.service.ts). */
export type EmployeeDetailsSection = 'personal' | 'contact' | 'emergency' | 'education' | 'ids' | 'bank';
/** todo: not sent; in_review: with HR; approved: locked for the employee; sent_back: HR asked again (with a note). */
/** not_needed: the person said it does not apply (the last company's payslip, on a first job); off the lists for them and HR. */
export type DetailsStatus = 'todo' | 'in_review' | 'approved' | 'sent_back' | 'not_needed';

export interface DetailsSectionState {
  status: DetailsStatus;
  sentAt?: Date;
  hrNote?: string;
  reviewedAt?: Date;
  reviewedByName?: string;
}

export interface EmployeeDetailsDocument {
  key: string;
  label: string;
  required: boolean;
  /** lifecycle_files ids; a file carried over from the onboarding journey keeps its journey. */
  fileIds: string[];
  status: DetailsStatus;
  hrNote?: string;
  uploadedAt?: Date;
  reviewedAt?: Date;
  reviewedByName?: string;
}

export interface EmployeeDetails {
  id: string;
  org: string;
  userId: string;
  /** Onboarding's shapes: personal, contact, education, experience, ids (secrets encrypted). */
  profile: Omit<CandidateProfile, 'bank' | 'savedAt'>;
  emergencyContact?: EmergencyContact;
  bank?: {
    holderName: string; bankName: string; ifsc: string; accountLast4: string; accountNumberEnc?: string;
    firstJob: boolean; uanLast4?: string; uanEnc?: string; nominees: PfNominee[];
  };
  sections: Partial<Record<EmployeeDetailsSection, DetailsSectionState>>;
  documents: EmployeeDetailsDocument[];
  /** The journey the first read copied answers and documents from. */
  seededFromJourneyId?: string;
  createdAt: Date;
  updatedAt: Date;
}
