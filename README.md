# TRCN Prep CBT

A standalone React app for TRCN Professional Qualifying Examination revision. It is separate from the Godot game at the repository root.

## Run locally

```sh
cd cbt
npm install
Copy-Item .env.example .env.local
```

Add your Supabase project URL and public anon/publishable key to `.env.local`, then configure the backend:

1. Create a Supabase project.
2. In the Supabase SQL Editor, run `supabase/schema.sql`, followed by `supabase/seed.sql`. If this project was already configured, re-run the updated `supabase/schema.sql` to install the latest tables and access policies; existing questions remain valid.
3. In **Authentication → Providers**, enable email/password sign-in. Choose whether email confirmation should be required.
4. Add the local and deployed app URLs to the Supabase Auth URL configuration.
5. Create your learner account in the app. To make it an admin, replace the example email in `supabase/promote_admin.sql` with that account's email and run the script in the Supabase SQL Editor. Sign out and back in to load the admin role.
6. Start the app with `npm run dev`.

The app requires an authenticated, active account before it requests the question bank. Questions are stored in Supabase with row-level security; attempt history is stored per learner, with policies restricting learner access to their own records. Learners can send app feedback from the dashboard, and admins can review it in the Admin console. Feedback is only readable by admins. Admins can manage questions, review learner accounts and recent results, and pause or restore learner access. Admin promotion is manual in SQL and is never available through public sign-up.

Admins can select **Import PDF** in the Admin console to extract selectable text and OCR scanned pages, review/edit the detected multiple-choice questions, then import them into the shared bank. Choices A–E, answer E, and answer keys ending in E are supported. Four-choice questions remain supported; use **Add option E** in the review editor if a fifth choice is needed. PDFs are processed in the browser and are not uploaded or stored; only the questions confirmed for import are saved. The import currently supports English OCR, PDFs up to 25 MB and 100 pages, and up to 250 detected questions per file. OCR may download its worker and English language data the first time, so an internet connection is required for scanned PDFs.

### Optional Gemini suggestions during PDF import

The PDF import screen can ask Gemini to suggest missing correct answers and short explanations. The original PDF is never sent; when the admin explicitly requests suggestions, only the question text and answer choices for up to 10 questions are sent to Google Gemini per request. AI output is not guaranteed to be correct, so review every suggestion and confirm them in the app before importing. If Gemini cannot confidently choose an answer, the question remains unresolved for manual review.

To enable this feature:

1. If a Gemini key has been shared in chat or another public place, revoke it and create a replacement in [Google AI Studio API Keys](https://aistudio.google.com/apikey). Never place the key in the React app, `.env.local`, or source control.
2. In the Supabase Dashboard, open **Edge Function Secrets** and add a secret named `GEMINI_API_KEY` with the replacement key as its value.
3. Install/use the Supabase CLI, sign in, and link this local `cbt` project to your Supabase project:

   ```sh
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase functions deploy ai-fill-pdf-questions
   ```

4. In the Admin console, open **Import PDF**, select a file, and click **Generate for up to 10 questions**. Repeat for further batches, review all suggestions, then confirm the review before importing.

If the function or secret is not configured, PDF extraction and manual question review still work; AI suggestions show an error instead of silently falling back.

Run the production build and focused checks with:

```sh
npm run build
npm test
```

## Included

- Email/password learner sign-up, login, and sign-out using Supabase Auth.
- 50 multiple-choice questions across five populated topics, loaded from the authenticated backend. Numeracy, ICT, Safeguarding, Literacy, Pedagogy, and General are also available as categories for admin-added questions.
- Admin console for question editing, learner access management, and recent exam-result review.
- Learner feedback form with an admin-only feedback inbox.
- Admin PDF import with browser-side text extraction, OCR for scanned pages, and a question review step.
- Five-choice A–E questions in the admin editor, PDF importer, learner exams, and AI suggestion validation, while keeping existing four-choice questions compatible.
- Optional, admin-only Gemini suggestions for missing PDF-import answers and explanations through a Supabase Edge Function.
- Study mode with immediate feedback and explanations.
- Timed exams draw 50 random questions across all topics for a 60-minute mixed-topic mock. Topic-specific timed exams use all available questions in the selected topic, with 72 seconds per question.
- Question navigation, review flags, a score breakdown, and answer explanations.
- Learner-specific attempt history stored in Supabase.

Never put a Supabase service-role key in the React app or any `VITE_` variable. The browser only uses the public anon/publishable key; row-level security protects the tables. Promote admins only through the Supabase SQL Editor. Apply the latest schema before promoting the first admin.

The questions were written from the subject areas covered by the provided TRCN study materials; they are not copied official past questions and this app is not endorsed by TRCN. Verify changing regulatory details with current official TRCN information.
