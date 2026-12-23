import { profileSchema, setActiveProfile } from '../src/services/activeProfile.js';

// Tests run as a backend student unless they set another profile; never as whoever's database this is.
export const STUDENT = profileSchema.parse({
  field: 'software',
  role: 'backend',
  jobTitle: 'backend engineer',
  intro: 'a final-year Computer Engineering student',
  graduation: 'May 2027',
  links: { github: 'https://github.com/your-username' },
  samples: [{ name: 'Booking API', pitch: 'I built a clinic booking API with 20+ endpoints', tech: ['Node.js', 'PostgreSQL'], topics: ['healthcare'] }],
});

setActiveProfile(STUDENT);
