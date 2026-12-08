import { plagueDoctorGrantInteractions } from './rules.js';
export const plagueDoctorFearmonger = plagueDoctorGrantInteractions.find(rule => rule.id === 'plague-doctor-fearmonger')!;
