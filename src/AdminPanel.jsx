import React, { useCallback, useEffect, useMemo, useState } from "react";
import { topics } from "./topics.js";
import { extractPdfText } from "./question-import.js";
import {
  applyAiQuestionSuggestions,
  getImportQuestionIssue,
  MAX_AI_SUGGESTION_BATCH,
  needsAiQuestionSuggestion,
  parseQuestionText,
} from "./question-import-utils.js";

const EMPTY_QUESTION = {
  id: "",
  topic: topics[0].id,
  prompt: "",
  options: ["", "", "", "", ""],
  answer: 0,
  explanation: "",
};

async function getAiSuggestionErrorMessage(error) {
  if (error?.context instanceof Response) {
    try {
      const body = await error.context.clone().json();
      if (typeof body.error === "string") return body.error;
    } catch (parseError) {
      console.error("Could not read the Gemini function error response.", parseError);
    }
  }
  return "The Gemini suggestion request failed. Check the Edge Function logs and GEMINI_API_KEY configuration.";
}

function AdminPanel({ supabase, adminUserId, email, questions, onQuestionsChanged, onSignOut }) {
  const [section, setSection] = useState("questions");
  const [learners, setLearners] = useState([]);
  const [attempts, setAttempts] = useState([]);
  const [feedback, setFeedback] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState("");
  const [search, setSearch] = useState("");
  const [topicFilter, setTopicFilter] = useState("all");
  const [questionState, setQuestionState] = useState("active");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState(EMPTY_QUESTION);
  const [savingQuestion, setSavingQuestion] = useState(false);
  const [importTopic, setImportTopic] = useState(topics[0].id);
  const [importQuestions, setImportQuestions] = useState([]);
  const [importFileName, setImportFileName] = useState("");
  const [importProgress, setImportProgress] = useState(null);
  const [importError, setImportError] = useState("");
  const [importStats, setImportStats] = useState(null);
  const [processingPdf, setProcessingPdf] = useState(false);
  const [savingImport, setSavingImport] = useState(false);
  const [fillingWithAi, setFillingWithAi] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiNotice, setAiNotice] = useState("");
  const [aiSuggestionsReviewed, setAiSuggestionsReviewed] = useState(false);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [profilesResult, rolesResult, attemptsResult, feedbackResult] = await Promise.all([
        supabase.from("learner_profiles").select("user_id, email, is_active, created_at").order("created_at", { ascending: false }),
        supabase.from("user_roles").select("user_id, role"),
        supabase.from("exam_attempts").select("id, user_id, percentage, correct_count, total_count, mode, topic_name, created_at").order("created_at", { ascending: false }).limit(200),
        supabase.from("app_feedback").select("id, user_id, category, message, created_at").order("created_at", { ascending: false }).limit(300),
      ]);
      const failed = [profilesResult, rolesResult, attemptsResult, feedbackResult].find((result) => result.error);
      if (failed?.error) throw failed.error;
      const roleByUser = new Map(rolesResult.data.map((record) => [record.user_id, record.role]));
      setLearners(profilesResult.data.map((profile) => ({
        ...profile,
        role: roleByUser.get(profile.user_id) ?? "learner",
      })));
      setAttempts(attemptsResult.data);
      setFeedback(feedbackResult.data);
    } catch (error) {
      console.error("Could not load admin data.", error);
      setLoadError("Admin data could not be loaded. Confirm you have applied the latest Supabase schema and are signed in with an admin account.");
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  const visibleQuestions = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    return questions.filter((question) => {
      const matchesState = questionState === "all" || (question.is_active !== false) === (questionState === "active");
      const matchesTopic = topicFilter === "all" || question.topic === topicFilter;
      const matchesSearch = !normalizedSearch || `${question.id} ${question.prompt}`.toLowerCase().includes(normalizedSearch);
      return matchesState && matchesTopic && matchesSearch;
    });
  }, [questions, questionState, search, topicFilter]);

  const learnerById = useMemo(() => new Map(learners.map((learner) => [learner.user_id, learner])), [learners]);
  const activeLearners = learners.filter((learner) => learner.role === "learner" && learner.is_active).length;
  const activeQuestionCount = questions.filter((question) => question.is_active !== false).length;

  const openNewQuestion = () => {
    setEditorOpen(true);
    setEditing(null);
    setDraft({ ...EMPTY_QUESTION, options: [...EMPTY_QUESTION.options] });
    setActionError("");
    setNotice("");
  };

  const openQuestion = (question) => {
    setEditorOpen(true);
    setEditing(question);
    setDraft({
      id: question.id,
      topic: question.topic,
      prompt: question.prompt,
      options: [...question.options],
      answer: question.answer,
      explanation: question.explanation,
    });
    setActionError("");
    setNotice("");
  };

  const saveQuestion = async (event) => {
    event.preventDefault();
    if (savingQuestion) return;
    setSavingQuestion(true);
    setActionError("");
    setNotice("");
    const row = {
      id: draft.id.trim(),
      topic: draft.topic,
      prompt: draft.prompt.trim(),
      options: draft.options.map((option) => option.trim()),
      answer: Number(draft.answer),
      explanation: draft.explanation.trim(),
      is_active: editing ? editing.is_active : true,
    };
    if (!row.id || !row.prompt || ![4, 5].includes(row.options.length)
      || row.options.some((option) => !option)
      || !Number.isInteger(row.answer) || row.answer < 0 || row.answer >= row.options.length
      || !row.explanation) {
      setActionError("Complete the question ID, question text, all answer choices, a correct answer, and explanation.");
      setSavingQuestion(false);
      return;
    }
    try {
      const request = editing
        ? supabase.from("exam_questions").update(row).eq("id", editing.id)
        : supabase.from("exam_questions").insert(row);
      const { data, error } = await request.select("id, topic, prompt, options, answer, explanation, is_active").single();
      if (error) throw error;
      onQuestionsChanged([...questions.filter((question) => question.id !== data.id), { ...data, answer: Number(data.answer) }].sort((a, b) => a.id.localeCompare(b.id)));
      setEditorOpen(false);
      setEditing(null);
      setNotice(editing ? "Question updated." : "Question added.");
    } catch (error) {
      console.error("Could not save question.", error);
      setActionError("Question could not be saved. Check that the ID is unique and the latest database schema is installed.");
    } finally {
      setSavingQuestion(false);
    }
  };

  const setQuestionActive = async (question) => {
    const nextState = question.is_active === false;
    if (!nextState && !window.confirm("Archive this question? It will leave new practice sessions but remain available for saved result reviews.")) return;
    setBusyId(question.id);
    setActionError("");
    setNotice("");
    try {
      const { data, error } = await supabase.from("exam_questions").update({ is_active: nextState }).eq("id", question.id).select("id, topic, prompt, options, answer, explanation, is_active").single();
      if (error) throw error;
      onQuestionsChanged(questions.map((item) => item.id === data.id ? { ...data, answer: Number(data.answer) } : item));
      setNotice(nextState ? "Question restored to the active bank." : "Question archived.");
    } catch (error) {
      console.error("Could not change question status.", error);
      setActionError("Question status could not be changed. Verify the admin permissions in Supabase.");
    } finally {
      setBusyId("");
    }
  };

  const setLearnerActive = async (learner) => {
    if (learner.user_id === adminUserId || learner.role === "admin") return;
    const nextState = !learner.is_active;
    setBusyId(learner.user_id);
    setActionError("");
    setNotice("");
    try {
      const { error } = await supabase.from("learner_profiles").update({ is_active: nextState }).eq("user_id", learner.user_id);
      if (error) throw error;
      setLearners((previous) => previous.map((item) => item.user_id === learner.user_id ? { ...item, is_active: nextState } : item));
      setNotice(nextState ? "Learner access restored." : "Learner access paused. Supabase policies will block future question and attempt requests.");
    } catch (error) {
      console.error("Could not change learner access.", error);
      setActionError("Learner access could not be changed. Verify the admin permissions in Supabase.");
    } finally {
      setBusyId("");
    }
  };

  const updateOption = (index, value) => {
    setDraft((current) => ({ ...current, options: current.options.map((option, optionIndex) => optionIndex === index ? value : option) }));
  };

  const addFifthDraftOption = () => {
    setDraft((current) => current.options.length === 4 ? { ...current, options: [...current.options, ""] } : current);
  };

  const processPdfUpload = async (event) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    setProcessingPdf(true);
    setImportQuestions([]);
    setImportProgress(null);
    setImportStats(null);
    setImportError("");
    setAiError("");
    setAiNotice("");
    setAiSuggestionsReviewed(false);
    setImportFileName(file.name);
    setNotice("");
    try {
      const extracted = await extractPdfText(file, setImportProgress);
      const parsed = parseQuestionText(extracted.text, importTopic);
      if (parsed.questions.length === 0) {
        throw new Error("No multiple-choice questions were detected. Use a PDF with selectable text or clearly scanned, numbered questions with A–E answer choices.");
      }

      const usedIds = new Set(questions.map((question) => question.id));
      const batchId = Date.now().toString(36);
      const drafts = parsed.questions.map((question, index) => {
        let id = `pdf-${batchId}-${index + 1}`;
        let suffix = 1;
        while (usedIds.has(id)) {
          id = `pdf-${batchId}-${index + 1}-${suffix}`;
          suffix += 1;
        }
        usedIds.add(id);
        return { ...question, id };
      });
      setImportQuestions(drafts);
      setImportStats({
        pageCount: extracted.pageCount,
        pageCountUsedOcr: extracted.pageCountUsedOcr,
        ignoredCount: parsed.ignoredCount,
      });
    } catch (error) {
      console.error("Could not extract questions from the PDF.", error);
      setImportError(error instanceof Error ? error.message : "The PDF could not be read. Try another PDF.");
    } finally {
      setProcessingPdf(false);
    }
  };

  const updateImportedQuestion = (index, field, value) => {
    setImportQuestions((current) => current.map((question, questionIndex) => (
      questionIndex === index ? { ...question, [field]: value } : question
    )));
  };

  const updateImportedOption = (questionIndex, optionIndex, value) => {
    setImportQuestions((current) => current.map((question, index) => (
      index === questionIndex
        ? { ...question, options: question.options.map((option, choiceIndex) => choiceIndex === optionIndex ? value : option) }
        : question
    )));
  };

  const addFifthImportedOption = (questionIndex) => {
    setImportQuestions((current) => current.map((question, index) => (
      index === questionIndex && question.options.length === 4
        ? { ...question, options: [...question.options, ""] }
        : question
    )));
  };

  const removeImportedQuestion = (index) => {
    setImportQuestions((current) => current.filter((_, questionIndex) => questionIndex !== index));
  };

  const questionsNeedingAi = importQuestions.filter(needsAiQuestionSuggestion);
  const questionsReadyForAi = questionsNeedingAi.filter((question) => (
    typeof question.prompt === "string"
    && question.prompt.trim().length > 0
    && Array.isArray(question.options)
    && [4, 5].includes(question.options.length)
    && question.options.every((option) => typeof option === "string" && option.trim().length > 0)
  ));
  const aiBatch = questionsReadyForAi.slice(0, MAX_AI_SUGGESTION_BATCH);
  const hasAiSuggestions = importQuestions.some((question) => question.aiSuggested);
  const importQuestionIssues = importQuestions.map((question, index) => getImportQuestionIssue(question, importQuestions, index));
  const importReady = importQuestions.length > 0
    && importQuestionIssues.every((issue) => !issue)
    && (!hasAiSuggestions || aiSuggestionsReviewed);

  const generateAiSuggestions = async () => {
    if (fillingWithAi || aiBatch.length === 0) return;
    setFillingWithAi(true);
    setAiError("");
    setAiNotice("");
    setAiSuggestionsReviewed(false);
    try {
      const { data, error } = await supabase.functions.invoke("ai-fill-pdf-questions", {
        body: {
          questions: aiBatch.map((question) => ({
            id: question.id,
            prompt: question.prompt,
            options: question.options,
            correctAnswerIndex: question.answer,
          })),
        },
      });
      if (error) throw error;
      const updatedQuestions = applyAiQuestionSuggestions(importQuestions, aiBatch, data?.suggestions);
      setImportQuestions(updatedQuestions);
      const unresolvedAnswers = updatedQuestions.filter((question) => question.aiSuggested && question.answer === null).length;
      const remainingAiQuestions = updatedQuestions.filter(needsAiQuestionSuggestion).length;
      setAiNotice(`${aiBatch.length} question${aiBatch.length === 1 ? "" : "s"} processed by Gemini. ${unresolvedAnswers} still need a correct answer selected manually.${remainingAiQuestions > 0 ? ` Select the button again for the next ${Math.min(MAX_AI_SUGGESTION_BATCH, remainingAiQuestions)} questions.` : ""} Verify every AI suggestion before importing.`);
    } catch (error) {
      console.error("Could not generate Gemini suggestions.", error);
      const detail = await getAiSuggestionErrorMessage(error);
      setAiError(`${detail} You can continue by editing the questions manually.`);
    } finally {
      setFillingWithAi(false);
    }
  };

  const saveImportedQuestions = async () => {
    if (savingImport || !importReady) return;
    setSavingImport(true);
    setImportError("");
    setNotice("");
    try {
      const rows = importQuestions.map(({ id, topic, prompt, options, answer, explanation }) => ({
        id,
        topic,
        prompt: prompt.trim(),
        options: options.map((option) => option.trim()),
        answer: Number(answer),
        explanation: explanation.trim(),
        is_active: true,
      }));
      const { data, error } = await supabase
        .from("exam_questions")
        .insert(rows)
        .select("id, topic, prompt, options, answer, explanation, is_active");
      if (error) throw error;
      const imported = data.map((question) => ({ ...question, answer: Number(question.answer) }));
      onQuestionsChanged([...questions, ...imported].sort((a, b) => a.id.localeCompare(b.id)));
      setImportQuestions([]);
      setImportFileName("");
      setImportStats(null);
      setAiError("");
      setAiNotice("");
      setAiSuggestionsReviewed(false);
      setNotice(`${imported.length} question${imported.length === 1 ? "" : "s"} imported. The PDF itself was not stored.`);
    } catch (error) {
      console.error("Could not import PDF questions.", error);
      setImportError("The reviewed questions could not be imported. Check that the latest Supabase schema is installed and that the question IDs are unique.");
    } finally {
      setSavingImport(false);
    }
  };

  return (
    <div className="admin-wrap">
      <header className="topbar">
        <div className="breadcrumb"><span>Workspace</span><span className="crumb-slash">/</span><strong>Admin console</strong></div>
        <div className="topbar-right"><span className="account-email">{email}</span><button className="signout-button" onClick={onSignOut}>Sign out</button><button className="text-button" onClick={loadAdminData}>Refresh</button></div>
      </header>
      <div className="admin-content">
        <div className="admin-heading">
          <div><span className="section-kicker">RESTRICTED ADMIN AREA</span><h1>Manage TRCN Prep</h1><p>Changes here apply to the shared question bank and learner accounts.</p></div>
          <span className="admin-badge">ADMIN ACCESS</span>
        </div>
        <div className="admin-stats">
          <div><span>Question bank</span><strong>{activeQuestionCount}</strong><small>Active questions</small></div>
          <div><span>Learner accounts</span><strong>{learners.filter((learner) => learner.role === "learner").length}</strong><small>{activeLearners} active</small></div>
          <div><span>Recent submissions</span><strong>{attempts.length}</strong><small>Latest 200 results</small></div>
        </div>
        <nav className="admin-tabs" aria-label="Admin sections">
          <button className={section === "questions" ? "admin-tab selected" : "admin-tab"} onClick={() => setSection("questions")}>Question bank</button>
          <button className={section === "pdf-import" ? "admin-tab selected" : "admin-tab"} onClick={() => setSection("pdf-import")}>Import PDF</button>
          <button className={section === "learners" ? "admin-tab selected" : "admin-tab"} onClick={() => setSection("learners")}>Learners</button>
          <button className={section === "results" ? "admin-tab selected" : "admin-tab"} onClick={() => setSection("results")}>Exam results</button>
          <button className={section === "feedback" ? "admin-tab selected" : "admin-tab"} onClick={() => setSection("feedback")}>Feedback ({feedback.length})</button>
        </nav>
        {loadError && <p className="admin-alert" role="alert">{loadError}</p>}
        {actionError && <p className="admin-alert" role="alert">{actionError}</p>}
        {notice && <p className="admin-notice" role="status">{notice}</p>}
        {loading ? <div className="admin-loading"><span className="auth-spinner" /> Loading admin data…</div> : (
          <>
            {section === "questions" && (
              <section className="admin-panel">
                <div className="admin-panel-heading"><div><h2>Question bank</h2><p>Add, update, or archive questions. Archived questions stay available in saved reviews.</p></div><button className="button button-primary" onClick={openNewQuestion}>Add question</button></div>
                <div className="admin-filters">
                  <input aria-label="Search questions" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search question text or ID" />
                  <select aria-label="Filter by topic" value={topicFilter} onChange={(event) => setTopicFilter(event.target.value)}><option value="all">All topics</option>{topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.name}</option>)}</select>
                  <select aria-label="Filter by status" value={questionState} onChange={(event) => setQuestionState(event.target.value)}><option value="active">Active</option><option value="archived">Archived</option><option value="all">All statuses</option></select>
                </div>
                {editorOpen && editing !== null && <p className="admin-editing-note">Editing question <strong>{editing.id}</strong></p>}
                {editorOpen && editing === null && <p className="admin-editing-note">Creating a new question</p>}
                {editorOpen && (
                  <form className="question-editor" onSubmit={saveQuestion}>
                    <div className="editor-heading"><h3>{editing ? "Edit question" : "New question"}</h3><button type="button" className="editor-close" onClick={() => { setEditorOpen(false); setEditing(null); setDraft(EMPTY_QUESTION); }}>Close</button></div>
                    <div className="editor-row editor-meta">
                      <label>Question ID<input value={draft.id} onChange={(event) => setDraft((current) => ({ ...current, id: event.target.value }))} placeholder="e.g. pro-11" required disabled={Boolean(editing)} pattern="[A-Za-z0-9_-]+" title="Use letters, numbers, underscores, and hyphens." /></label>
                      <label>Topic<select value={draft.topic} onChange={(event) => setDraft((current) => ({ ...current, topic: event.target.value }))}>{topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.name}</option>)}</select></label>
                    </div>
                    <label>Question text<textarea value={draft.prompt} onChange={(event) => setDraft((current) => ({ ...current, prompt: event.target.value }))} rows={3} required /></label>
                    <div className="editor-options"><strong>Answer choices</strong>{draft.options.map((option, index) => <label key={index}><span>{String.fromCharCode(65 + index)}</span><input value={option} onChange={(event) => updateOption(index, event.target.value)} required /></label>)}{draft.options.length === 4 && <button type="button" className="text-button" onClick={addFifthDraftOption}>Add option E</button>}</div>
                    <label>Correct answer<select value={draft.answer} onChange={(event) => setDraft((current) => ({ ...current, answer: Number(event.target.value) }))}>{draft.options.map((_, index) => <option key={index} value={index}>{String.fromCharCode(65 + index)}</option>)}</select></label>
                    <label>Explanation<textarea value={draft.explanation} onChange={(event) => setDraft((current) => ({ ...current, explanation: event.target.value }))} rows={3} required /></label>
                    <div className="editor-actions"><button type="button" className="button button-outline" onClick={() => { setEditorOpen(false); setEditing(null); setDraft(EMPTY_QUESTION); }}>Cancel</button><button type="submit" className="button button-primary" disabled={savingQuestion}>{savingQuestion ? "Saving…" : "Save question"}</button></div>
                  </form>
                )}
                <div className="admin-question-list">
                  {visibleQuestions.length === 0 ? <p className="admin-empty">No questions match these filters.</p> : visibleQuestions.map((question) => (
                    <article className={`admin-question-row ${question.is_active === false ? "is-archived" : ""}`} key={question.id}>
                      <div className="admin-question-main"><span className="admin-question-id">{question.id}</span><span className="admin-question-topic">{topics.find((topic) => topic.id === question.topic)?.name ?? question.topic}</span><p>{question.prompt}</p></div>
                      <div className="admin-question-actions"><button className="text-button" onClick={() => openQuestion(question)}>Edit</button><button className="text-button" disabled={busyId === question.id} onClick={() => setQuestionActive(question)}>{question.is_active === false ? "Restore" : "Archive"}</button></div>
                    </article>
                  ))}
                </div>
              </section>
            )}
            {section === "pdf-import" && (
              <section className="admin-panel">
                <div className="admin-panel-heading">
                  <div><h2>Import questions from PDF</h2><p>Extract, review, and edit every question before adding it to the shared question bank.</p></div>
                </div>
                <div className="pdf-import-controls">
                  <label>Default topic for detected questions
                    <select value={importTopic} onChange={(event) => setImportTopic(event.target.value)} disabled={processingPdf || savingImport || fillingWithAi}>
                      {topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.name}</option>)}
                    </select>
                  </label>
                  <label className="pdf-file-picker">
                    <span>{processingPdf ? "Reading PDF…" : "Choose PDF file"}</span>
                    <input type="file" accept=".pdf,application/pdf" onChange={processPdfUpload} disabled={processingPdf || savingImport || fillingWithAi} />
                  </label>
                  <p className="pdf-privacy-note">PDFs are processed in this browser and are not uploaded or stored. Only questions you import are saved. Scanned pages use English OCR; its support files may download the first time.</p>
                </div>
                {processingPdf && (
                  <div className="pdf-progress" role="status" aria-live="polite">
                    <div className="pdf-progress-copy">
                      <strong>{importProgress?.stage === "ocr" ? "Reading scanned pages" : "Extracting PDF text"}</strong>
                      <span>{importProgress?.detail || `Page ${importProgress?.currentPage ?? 0} of ${importProgress?.totalPages ?? 0}`}</span>
                    </div>
                    <progress max="100" value={importProgress?.percent ?? 0} aria-label="PDF processing progress" />
                  </div>
                )}
                {importError && <p className="admin-alert" role="alert">{importError}</p>}
                {importStats && (
                  <div className="pdf-import-summary" role="status">
                    <strong>{importQuestions.length} questions detected</strong>
                    <span>Source: {importFileName}</span>
                    <span>{importStats.pageCountUsedOcr} of {importStats.pageCount} pages needed OCR.</span>
                    {importStats.ignoredCount > 0 && <span>{importStats.ignoredCount} numbered text fragment{importStats.ignoredCount === 1 ? " was" : "s were"} skipped because fewer than two choices were found.</span>}
                    <span>AI help is optional. Verify detected or AI-suggested answers; any unanswered questions must be completed manually.</span>
                  </div>
                )}
                {importQuestions.length > 0 && (
                  <div className="pdf-ai-panel">
                    <div>
                      <strong>AI answer and explanation suggestions</strong>
                      <p>Gemini receives only the question text and choices, not the PDF or learner data. Suggestions can be wrong; review them before importing. Provider quotas or charges may apply.</p>
                    </div>
                    <button type="button" className="button button-outline" onClick={generateAiSuggestions} disabled={fillingWithAi || aiBatch.length === 0 || savingImport}>
                      {fillingWithAi ? "Asking Gemini…" : aiBatch.length > 0 ? `Generate for up to ${Math.min(MAX_AI_SUGGESTION_BATCH, questionsReadyForAi.length)} questions` : questionsNeedingAi.length > 0 ? "Complete question text and choices first" : "No more AI suggestions needed"}
                    </button>
                  </div>
                )}
                {aiError && <p className="admin-alert" role="alert">{aiError}</p>}
                {aiNotice && <p className="admin-notice" role="status">{aiNotice}</p>}
                {importQuestions.length > 0 && (
                  <>
                    <div className="pdf-review-list">
                      {importQuestions.map((question, index) => {
                        const topicName = topics.find((topic) => topic.id === question.topic)?.name ?? question.topic;
                        const issue = importQuestionIssues[index];
                        return (
                          <details className={`pdf-review-card ${issue ? "has-issue" : ""}`} key={question.id} open={index === 0}>
                            <summary>
                              <span>Question {index + 1} <small>{question.id}</small></span>
                              <span className={issue ? "pdf-review-status needs-review" : "pdf-review-status"}>{issue ? "Needs review" : question.aiSuggested ? "AI suggestion — verify" : `Answer ${String.fromCharCode(65 + question.answer)} selected`}</span>
                            </summary>
                            <div className="pdf-review-fields">
                              <div className="editor-row editor-meta">
                                <label>Topic
                                  <select value={question.topic} onChange={(event) => updateImportedQuestion(index, "topic", event.target.value)} disabled={fillingWithAi}>
                                    {topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.name}</option>)}
                                  </select>
                                </label>
                                <label>Correct answer
                                  <select value={question.answer ?? ""} onChange={(event) => updateImportedQuestion(index, "answer", event.target.value === "" ? null : Number(event.target.value))} aria-invalid={!Number.isInteger(question.answer)} disabled={fillingWithAi}>
                                    <option value="">Select correct answer</option>
                                    {question.options.map((_, optionIndex) => <option key={optionIndex} value={optionIndex}>{String.fromCharCode(65 + optionIndex)}</option>)}
                                  </select>
                                </label>
                              </div>
                              <label>Question text
                                <textarea rows={3} value={question.prompt} onChange={(event) => updateImportedQuestion(index, "prompt", event.target.value)} aria-invalid={!question.prompt.trim()} disabled={fillingWithAi} />
                              </label>
                              <div className="editor-options"><strong>Answer choices</strong>{question.options.map((option, optionIndex) => (
                                <label key={optionIndex}><span>{String.fromCharCode(65 + optionIndex)}</span><input value={option} onChange={(event) => updateImportedOption(index, optionIndex, event.target.value)} aria-label={`Question ${index + 1}, choice ${String.fromCharCode(65 + optionIndex)}`} aria-invalid={!option.trim()} disabled={fillingWithAi} /></label>
                              ))}{question.options.length === 4 && <button type="button" className="text-button" onClick={() => addFifthImportedOption(index)} disabled={fillingWithAi}>Add option E</button>}</div>
                              <label>Explanation
                                <textarea rows={2} value={question.explanation} onChange={(event) => updateImportedQuestion(index, "explanation", event.target.value)} disabled={fillingWithAi} />
                              </label>
                              {question.aiSuggested && <p className={question.aiUncertain ? "pdf-question-issue" : "pdf-ai-review-note"} role="status">{question.aiUncertain ? "Gemini could not confidently select an answer. Choose the correct answer manually." : "Gemini suggested this answer and explanation. Check them against your source."}</p>}
                              {issue && <p className="pdf-question-issue" role="status">{issue}</p>}
                              <button type="button" className="text-button pdf-remove-question" onClick={() => removeImportedQuestion(index)} disabled={fillingWithAi}>Remove question</button>
                            </div>
                          </details>
                        );
                      })}
                    </div>
                    <div className="pdf-import-actions">
                      <span>{importQuestionIssues.filter(Boolean).length} question{importQuestionIssues.filter(Boolean).length === 1 ? "" : "s"} need review.</span>
                      <button className="button button-primary" onClick={saveImportedQuestions} disabled={!importReady || savingImport || fillingWithAi}>
                        {savingImport ? "Importing…" : `Import ${importQuestions.length} question${importQuestions.length === 1 ? "" : "s"}`}
                      </button>
                    </div>
                    {hasAiSuggestions && <label className="pdf-ai-review-confirm"><input type="checkbox" checked={aiSuggestionsReviewed} onChange={(event) => setAiSuggestionsReviewed(event.target.checked)} disabled={fillingWithAi || savingImport} />I checked the AI-suggested answers and explanations before importing.</label>}
                  </>
                )}
              </section>
            )}
            {section === "learners" && (
              <section className="admin-panel">
                <div className="admin-panel-heading"><div><h2>Learner accounts</h2><p>Pause or restore learner access. Admin accounts are protected from this control.</p></div></div>
                <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Learner</th><th>Joined</th><th>Role</th><th>Access</th><th>Action</th></tr></thead><tbody>
                  {learners.map((learner) => <tr key={learner.user_id}><td><strong>{learner.email || "No email recorded"}</strong><small>{learner.user_id === adminUserId ? "Your account" : learner.user_id.slice(0, 8)}</small></td><td>{new Date(learner.created_at).toLocaleDateString()}</td><td><span className={`role-chip ${learner.role === "admin" ? "role-admin" : ""}`}>{learner.role}</span></td><td><span className={`access-chip ${learner.is_active ? "access-active" : "access-paused"}`}>{learner.is_active ? "Active" : "Paused"}</span></td><td>{learner.role === "admin" || learner.user_id === adminUserId ? <span className="protected-label">Protected</span> : <button className={`small-action ${learner.is_active ? "action-pause" : "action-restore"}`} disabled={busyId === learner.user_id} onClick={() => setLearnerActive(learner)}>{busyId === learner.user_id ? "Saving…" : learner.is_active ? "Pause access" : "Restore access"}</button>}</td></tr>)}
                  {learners.length === 0 && <tr><td colSpan="5">No learner accounts found.</td></tr>}
                </tbody></table></div>
              </section>
            )}
            {section === "results" && (
              <section className="admin-panel">
                <div className="admin-panel-heading"><div><h2>Recent exam results</h2><p>Showing the latest {attempts.length} submissions, up to 200.</p></div></div>
                <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Learner</th><th>Topic</th><th>Mode</th><th>Score</th><th>Submitted</th></tr></thead><tbody>
                  {attempts.map((attempt) => <tr key={attempt.id}><td><strong>{learnerById.get(attempt.user_id)?.email ?? "Unknown learner"}</strong></td><td>{attempt.topic_name}</td><td>{attempt.mode === "exam" ? "Timed exam" : "Study mode"}</td><td><strong className={attempt.percentage >= 70 ? "score-good" : "score-low"}>{attempt.percentage}%</strong><small>{attempt.correct_count}/{attempt.total_count} correct</small></td><td>{new Date(attempt.created_at).toLocaleString()}</td></tr>)}
                  {attempts.length === 0 && <tr><td colSpan="5">No exam attempts have been submitted yet.</td></tr>}
                </tbody></table></div>
              </section>
            )}
            {section === "feedback" && (
              <section className="admin-panel">
                <div className="admin-panel-heading"><div><h2>Learner feedback</h2><p>Recent feedback sent from the app. Showing up to {feedback.length} submissions.</p></div></div>
                <div className="feedback-inbox">
                  {feedback.length === 0 ? <p className="admin-empty">No feedback has been submitted yet.</p> : feedback.map((item) => (
                    <article className="feedback-inbox-item" key={item.id}>
                      <div className="feedback-inbox-heading"><span className="feedback-category">{item.category === "bug" ? "Problem or error" : item.category === "suggestion" ? "Suggestion" : "Other feedback"}</span><strong>{learnerById.get(item.user_id)?.email ?? "Unknown learner"}</strong><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time></div>
                      <p>{item.message}</p>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default AdminPanel;
