import { describe, expect, it } from 'vitest';
import { firstNameFor, lineContext, LINKEDIN_NOTE_LIMIT, resumeFileName, templateValues } from '../src/services/composer.js';
import { loadTemplate, parseTemplate, renderTemplate, TEMPLATE_NAMES, TemplateError, textToHtml } from '../src/services/template.js';
import { STUDENT } from './profile.setup.js';

const values = { firstName: 'Priya', company: 'Acme', personalizedLine: 'I saw that Acme builds fleet software.', senderName: 'Vedant Patil', senderFirstName: 'Vedant' };

describe('parseTemplate', () => {
  it('splits off the subject line, ignoring a BOM, CRLF and blank lines before it', () => {
    const t = parseTemplate('initial', '﻿\r\nSubject: Hello {{company}}\r\n\r\nHi {{firstName}},\r\nBody\r\n');
    expect(t).toEqual({ name: 'initial', subject: 'Hello {{company}}', body: 'Hi {{firstName}},\nBody' });
  });

  it('requires a subject on the initial email and forbids one on follow-ups', () => {
    expect(() => parseTemplate('initial', 'Hi there')).toThrow(/must start with a "Subject: ..." line/);
    expect(() => parseTemplate('followup1', 'Subject: Bump\n\nHi')).toThrow(/remove its Subject line/);
    expect(() => parseTemplate('job-initial', 'Hi there')).toThrow(/must start with a "Subject: ..." line/);
    expect(() => parseTemplate('job-followup2', 'Subject: Bump\n\nHi')).toThrow(/remove its Subject line/);
    expect(() => parseTemplate('followup2', '\n\n')).toThrow(/has no body/);
  });
});

describe('renderTemplate', () => {
  const template = parseTemplate('initial', 'Subject: Internship at {{ company }}\n\nHi {{firstName}},\n\n{{personalizedLine}}\n\n{{senderName}}');

  it('fills every placeholder, with or without spaces inside the braces', () => {
    const email = renderTemplate(template, values);
    expect(email.subject).toBe('Internship at Acme');
    expect(email.text).toBe('Hi Priya,\n\nI saw that Acme builds fleet software.\n\nVedant Patil');
  });

  it('fails loudly on empty values, with a hint on how to fix them', () => {
    expect(() => renderTemplate(template, { ...values, senderName: '  ' }, { senderName: 'set SENDER_NAME in .env' })).toThrow(
      'templates/initial.md: {{senderName}} has no value (set SENDER_NAME in .env)',
    );
  });

  it('names unknown placeholders and lists the available ones', () => {
    const typo = parseTemplate('initial', 'Subject: Hi\n\nHi {{firstname}}');
    expect(() => renderTemplate(typo, values)).toThrow(/unknown placeholder \{\{firstname\}\} \(available: \{\{firstName\}\}/);
  });

  it('catches malformed placeholders and braces that came in through a value', () => {
    const malformed = parseTemplate('initial', 'Subject: Hi\n\nHi {company} and {{first name}}');
    expect(() => renderTemplate(malformed, values)).toThrow(TemplateError);
    expect(() => renderTemplate(template, { ...values, personalizedLine: 'Saw {{this}}' })).toThrow(/unfilled placeholder/);
  });
});

describe('textToHtml', () => {
  it('escapes text, keeps paragraphs and line breaks, and links URLs', () => {
    const out = textToHtml('Hi <Priya> & co,\nline two\n\nSee https://github.com/me.');
    expect(out).toContain('Hi &lt;Priya&gt; &amp; co,<br>\nline two</p>');
    expect(out).toContain('See <a href="https://github.com/me">https://github.com/me</a>.</p>');
  });
});

describe('shipped templates', () => {
  it.each(TEMPLATE_NAMES)('templates/%s.md renders with the standard values', async (name) => {
    const template = await loadTemplate(name);
    const email = renderTemplate(template, {
      ...templateValues({ lead: { name: 'Priya', personalizedLine: values.personalizedLine }, company: { name: 'Acme', openRole: 'Backend Engineer' } }, STUDENT.samples),
      ...values,
      topic: 'Node.js and Django',
      work: 'works on Node.js and Django projects',
      linkedinAsk: 'Are you open to a backend intern?',
    });
    expect(email.text).not.toMatch(/[{}]/);
    if (name === 'initial') {
      expect(email.subject).toBeTruthy();
      // Who you are, then why this company.
      expect(email.text.split('\n')[2]).toMatch(/^I'm Vedant, .+ I saw that Acme builds fleet software\.$/);
    }
    if (name === 'job-initial') {
      expect(email.subject).toBe('Backend Engineer role at Acme');
      // Who you are and when you graduate, why this company, then the role.
      expect(email.text.split('\n')[2]).toBe(
        "I'm Vedant, a final-year Computer Engineering student graduating in May 2027. " +
          "I saw that Acme builds fleet software. I'd like to apply for the Backend Engineer role.",
      );
    }
    // Follow-ups to a job email don't fall back to asking for an internship.
    if (name === 'job-followup1' || name === 'job-followup2') expect(email.text).not.toContain('intern');
    if (name === 'linkedin') {
      // A long company name and topic still fit a free account's note.
      const long = renderTemplate(template, {
        ...values,
        intro: STUDENT.intro,
        firstName: 'Tanveer',
        company: 'Bluebenz Digitizations',
        work: 'works on Python and MongoDB projects',
        linkedinAsk: 'Are you open to a backend intern?',
      });
      expect(long.text.length).toBeLessThanOrEqual(LINKEDIN_NOTE_LIMIT);
    }
  });
});

describe('lineContext', () => {
  const parts = {
    lead: { name: 'Ajay', personalizedLine: 'I saw that Acme builds ERP software.' },
    company: { name: 'Acme Pvt Ltd', techStack: ['Java'] },
  };
  const projects = [{ name: 'API', pitch: 'I built a booking API', tech: ['Node.js'], topics: [] }];

  it('gives the review card the email around the opening line, without the greeting', () => {
    const template = parseTemplate(
      'initial',
      "Subject: Hi\n\nHi {{firstName}},\n\nI'm a student looking for an internship. {{personalizedLine}}\n\n{{projectLine}}\n\nWould you have room?",
    );
    expect(lineContext(template, parts, projects)).toEqual({
      before: "I'm a student looking for an internship.",
      after: 'Most of my work is in Node.js. I built a booking API.',
    });
  });

  it('handles a line right after the greeting, and templates it cannot show', () => {
    expect(lineContext(parseTemplate('initial', 'Subject: Hi\n\nHi {{firstName}}, {{personalizedLine}}\n\nBye'), parts, projects)).toEqual({
      before: '',
      after: 'Bye',
    });
    expect(lineContext(parseTemplate('initial', 'Subject: Hi\n\nHi {{firstName}}'), parts, projects)).toBeNull();
    // {{projectLine}} without projects.json can't be rendered: the card falls back to the line alone.
    expect(lineContext(parseTemplate('initial', 'Subject: Hi\n\n{{personalizedLine}}\n\n{{projectLine}}'), parts, null)).toBeNull();
  });
});

describe('resumeFileName', () => {
  it('sends the resume under your name, keeping the file on disk as it is', () => {
    expect(resumeFileName('Vedant Patil', './resume.pdf')).toBe('Vedant_Patil_Resume.pdf');
    expect(resumeFileName('  Vedant P. ', 'D:/cv/cv-2026.PDF')).toBe('Vedant_P_Resume.PDF');
    expect(resumeFileName('Your Name', './resume.pdf')).toBe('resume.pdf'); // the .env example
    expect(resumeFileName(undefined, './resume.pdf')).toBe('resume.pdf');
  });
});

describe('greeting', () => {
  it.each([
    ['Rahul Sharma', 'Rahul'],
    ['priya', 'Priya'],
    ['R Sharma', null], // initial only
    ['Grow', null], // mailbox words stored by older versions
    ['Sales Kr', null],
    ['Salesva', null], // "salesva@": a mailbox word with a code stuck on
    ['Hiren Shah', 'Hiren'],
    ['Pmo', null], // stored for pmo@ by older versions
    ['Mr. Tanveer Patel', 'Tanveer'],
    ['Dr. A. K. Mehta', null],
    ['Tech Team', null],
    [null, null],
  ])('%s -> %s', (name, expected) => {
    expect(firstNameFor(name)).toBe(expected);
  });

  it('greets "there" when the name is unknown and uses the short company name', () => {
    const v = templateValues({ lead: { name: 'Learning', personalizedLine: 'x' }, company: { name: 'Grras Solutions Pvt. Ltd.' } });
    expect(v.firstName).toBe('there');
    expect(v.company).toBe('Grras Solutions');
  });
});
