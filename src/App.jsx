import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { createAttemptQuestions, formatTime, getExamSettings, getTopicQuestionCount, gradeAttempt, MIXED_EXAM_QUESTION_COUNT } from "./quiz-utils.js";
import { topics } from "./topics.js";
import { isSupabaseConfigured, supabase } from "./supabase.js";

const AdminPanel = lazy(() => import("./AdminPanel.jsx"));

function fromAttemptRow(row, questionBank) {
  const questionById = new Map(questionBank.map((question) => [question.id, question]));
  const attemptQuestions = Array.isArray(row.question_snapshot) && row.question_snapshot.length > 0
    ? row.question_snapshot
    : row.question_ids.map((id) => questionById.get(id)).filter(Boolean);
  const grade = gradeAttempt(attemptQuestions, row.answers);
  return {
    ...grade,
    correct: row.correct_count,
    total: row.total_count,
    percentage: row.percentage,
    mode: row.mode,
    topicName: row.topic_name,
    date: row.created_at,
    timeSpent: row.time_spent,
    timedOut: row.timed_out,
    questionIds: row.question_ids,
    answers: row.answers,
    attemptQuestions,
  };
}

function Icon({ name, size = 20 }) {
  const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };
  const paths = {
    book: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22z" /><path d="M4 5.5v14A2.5 2.5 0 0 1 6.5 17H20" /><path d="M8 7h8M8 10h7" /></>,
    home: <><path d="m3 10 9-7 9 7" /><path d="M5 9v12h14V9M9 21v-7h6v7" /></>,
    practice: <><circle cx="12" cy="12" r="9" /><path d="m9 12 2 2 4-5" /></>,
    chart: <><path d="M4 19V5M4 19h17" /><path d="m7 15 4-4 3 2 6-7" /></>,
    message: <><path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z" /></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    close: <><path d="m18 6-12 12M6 6l12 12" /></>,
    bookmark: <path d="M6 4h12v17l-6-4-6 4z" />,
    back: <><path d="M19 12H5M11 18l-6-6 6-6" /></>,
    admin: <><path d="M12 3 4.5 6v5c0 5 3.2 8.5 7.5 10 4.3-1.5 7.5-5 7.5-10V6z" /><path d="m9 12 2 2 4-4" /></>,
  };
  return <svg {...common}>{paths[name]}</svg>;
}

function Brand({ compact = false }) {
  return (
    <div className={`brand ${compact ? "brand-compact" : ""}`}>
      <span className="brand-mark"><Icon name="book" size={22} /></span>
      <span className="brand-copy"><strong>TRCN Prep</strong><small>LEARN WITH PURPOSE</small></span>
    </div>
  );
}

function App() {
  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser] = useState(null);
  const [authStartupError, setAuthStartupError] = useState("");
  const [account, setAccount] = useState(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState("");
  const [questionBank, setQuestionBank] = useState([]);
  const [bankLoading, setBankLoading] = useState(true);
  const [bankError, setBankError] = useState("");
  const [screen, setScreen] = useState("home");
  const [activeNav, setActiveNav] = useState("home");
  const [mode, setMode] = useState("practice");
  const [selectedTopic, setSelectedTopic] = useState("all");
  const [practiceCount, setPracticeCount] = useState(20);
  const [attemptQuestions, setAttemptQuestions] = useState([]);
  const [answers, setAnswers] = useState({});
  const [marked, setMarked] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [initialSeconds, setInitialSeconds] = useState(0);
  const [attempts, setAttempts] = useState([]);
  const [historyError, setHistoryError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [showAllReview, setShowAllReview] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [savingAttempt, setSavingAttempt] = useState(false);
  const [startingAttempt, setStartingAttempt] = useState(false);
  const [accountError, setAccountError] = useState("");

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return undefined;
    }

    let active = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setUser(session?.user ?? null);
    });

    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) {
        console.error("Could not restore the Supabase session.", error);
        setAuthStartupError(error.message);
      }
      setUser(data.session?.user ?? null);
      setAuthLoading(false);
    }).catch((error) => {
      if (!active) return;
      console.error("Could not restore the Supabase session.", error);
      setAuthStartupError("Could not connect to the authentication service.");
      setAuthLoading(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (authLoading || user) return;
    setScreen("home");
    setAttempts([]);
    setResult(null);
    setAttemptQuestions([]);
    setQuestionBank([]);
    setBankError("");
    setAccount(null);
    setProfileError("");
    setProfileLoading(false);
  }, [authLoading, user]);

  useEffect(() => {
    if (!user || !supabase) {
      setAccount(null);
      setProfileError("");
      setProfileLoading(false);
      return undefined;
    }

    let active = true;
    setProfileLoading(true);
    setProfileError("");
    Promise.all([
      supabase.from("learner_profiles").select("is_active").eq("user_id", user.id).single(),
      supabase.from("user_roles").select("role").eq("user_id", user.id).maybeSingle(),
    ]).then(([profileResult, roleResult]) => {
      if (!active) return;
      if (profileResult.error) throw profileResult.error;
      if (roleResult.error) throw roleResult.error;
      if (!profileResult.data) throw new Error("Learner profile is missing.");
      setAccount({ isActive: profileResult.data.is_active, role: roleResult.data?.role ?? "learner" });
    }).catch((error) => {
      if (!active) return;
      console.error("Could not verify learner access.", error);
      setProfileError("We couldn't verify account permissions. Apply the latest Supabase schema, then sign in again.");
    }).finally(() => {
      if (active) setProfileLoading(false);
    });

    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    if (!user || !supabase || profileLoading || !account?.isActive) {
      setBankLoading(false);
      return undefined;
    }

    let active = true;
    setBankLoading(true);
    setBankError("");
    setQuestionBank([]);
    supabase.from("exam_questions")
      .select("id, topic, prompt, options, answer, explanation, is_active")
      .order("id", { ascending: true })
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          console.error("Could not load the protected question bank.", error);
          setBankError("We couldn't load the CBT question bank. Check that the Supabase schema and question seed have been installed.");
          return;
        }
        setQuestionBank(data.map((question) => ({ ...question, answer: Number(question.answer) })));
      })
      .catch((error) => {
        if (!active) return;
        console.error("Could not load the protected question bank.", error);
        setBankError("We couldn't load the CBT question bank. Check your connection and Supabase setup.");
      })
      .finally(() => {
        if (active) setBankLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user, profileLoading, account?.isActive]);

  useEffect(() => {
    if (!user || !supabase || questionBank.length === 0) return undefined;

    let active = true;
    setHistoryLoading(true);
    setHistoryError("");
    supabase.from("exam_attempts")
      .select("id, percentage, correct_count, total_count, mode, topic_name, time_spent, timed_out, question_ids, question_snapshot, answers, created_at")
      .order("created_at", { ascending: false })
      .eq("user_id", user.id)
      .limit(20)
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          console.error("Could not load learner attempt history.", error);
          setHistoryError("We couldn't load your saved practice history. Please check your connection and try again.");
          return;
        }
        const savedAttempts = data.map((row) => fromAttemptRow(row, questionBank));
        setAttempts(savedAttempts);
        if (savedAttempts.length > 0) {
          setResult((previous) => previous ?? savedAttempts[0]);
          setAttemptQuestions((previous) => previous.length ? previous : savedAttempts[0].attemptQuestions);
        }
      })
      .catch((error) => {
        if (!active) return;
        console.error("Could not load learner attempt history.", error);
        setHistoryError("We couldn't load your saved practice history. Please check your connection and try again.");
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user, questionBank]);

  const topicCount = getTopicQuestionCount(selectedTopic, questionBank);
  const topicName = selectedTopic === "all"
    ? "All topics"
    : topics.find((topic) => topic.id === selectedTopic)?.name ?? "Selected topic";
  const currentQuestion = attemptQuestions[currentIndex];
  const answeredCount = Object.keys(answers).length;
  const bestScore = attempts.length ? Math.max(...attempts.map((attempt) => attempt.percentage)) : null;

  const startAttempt = async ({ modeOverride = mode, topicOverride = selectedTopic } = {}) => {
    if (!account?.isActive) {
      setAccountError("Your learner access is paused. Contact an administrator if you think this is an error.");
      return;
    }
    if (startingAttempt) return;
    setStartingAttempt(true);
    try {
      const { data: access, error: accessError } = await supabase.from("learner_profiles").select("is_active").eq("user_id", user.id).single();
      if (accessError) throw accessError;
      if (!access.is_active) {
        setAccount((previous) => previous ? { ...previous, isActive: false } : previous);
        setAccountError("Your learner access is paused. Contact an administrator if you think this is an error.");
        return;
      }
      const availableCount = getTopicQuestionCount(topicOverride, questionBank);
      if (modeOverride === "exam" && topicOverride === "all" && availableCount < MIXED_EXAM_QUESTION_COUNT) {
        setAccountError(`The mixed-topic exam needs ${MIXED_EXAM_QUESTION_COUNT} active questions, but only ${availableCount} are available. Add or reactivate questions to continue.`);
        return;
      }
      if (availableCount === 0) {
        setAccountError("No questions are available in this topic yet. Choose another topic or ask an admin to add questions.");
        return;
      }
      setAccountError("");
      const examSettings = modeOverride === "exam" ? getExamSettings(topicOverride, availableCount) : null;
      const limit = modeOverride === "exam" ? examSettings.questionCount : Math.min(practiceCount, availableCount);
      const selected = createAttemptQuestions({ topicId: topicOverride, count: limit, questionBank });
      const duration = modeOverride === "exam" ? examSettings.durationSeconds : 0;
      setMode(modeOverride);
      setSelectedTopic(topicOverride);
      setAttemptQuestions(selected);
      setAnswers({});
      setMarked([]);
      setCurrentIndex(0);
      setSecondsLeft(duration);
      setInitialSeconds(duration);
      setResult(null);
      setScreen("quiz");
      setAccountError("");
    } catch (error) {
      console.error("Could not verify access before starting an attempt.", error);
      setAccountError("We couldn't verify your account access. Please try again.");
    } finally {
      setStartingAttempt(false);
    }
  };

  const finishAttempt = useCallback(async (timedOut = false) => {
    const grade = gradeAttempt(attemptQuestions, answers);
    const finished = {
      ...grade,
      mode,
      topicName,
      date: new Date().toISOString(),
      timeSpent: initialSeconds - secondsLeft,
      timedOut,
      questionIds: attemptQuestions.map((question) => question.id),
      answers: { ...answers },
    };
    setResult(finished);
    setScreen("results");
    setActiveNav("results");
    setSaveError("");
    setSavingAttempt(true);
    try {
      const { data, error } = await supabase.from("exam_attempts").insert({
        user_id: user.id,
        percentage: grade.percentage,
        correct_count: grade.correct,
        total_count: grade.total,
        mode,
        topic_name: topicName,
        time_spent: finished.timeSpent,
        timed_out: timedOut,
        question_ids: finished.questionIds,
        question_snapshot: attemptQuestions,
        answers: finished.answers,
      }).select("created_at").single();
      if (error) throw error;
      const saved = { ...finished, date: data.created_at };
      setResult(saved);
      setAttempts((previous) => [saved, ...previous].slice(0, 20));
    } catch (error) {
      console.error("Could not save learner attempt.", error);
      setSaveError("Your result is shown, but it couldn't be saved to your account. Please check your connection and try again.");
    } finally {
      setSavingAttempt(false);
    }
  }, [answers, attemptQuestions, initialSeconds, mode, secondsLeft, topicName, user]);

  useEffect(() => {
    if (screen !== "quiz" || mode !== "exam" || secondsLeft <= 0) return undefined;
    const timerId = window.setInterval(() => {
      setSecondsLeft((remaining) => remaining - 1);
    }, 1000);
    return () => window.clearInterval(timerId);
  }, [mode, screen, secondsLeft]);

  useEffect(() => {
    if (screen === "quiz" && mode === "exam" && secondsLeft === 0) {
      finishAttempt(true);
    }
  }, [finishAttempt, mode, screen, secondsLeft]);

  const handleExit = () => {
    if (window.confirm("Leave this attempt? Your answers will not be submitted.")) {
      setScreen("home");
      setActiveNav("home");
    }
  };

  const handleNavigation = (destination) => {
    if (destination === "admin" && account?.role !== "admin") return;
    if (screen === "quiz" && destination !== "quiz") {
      handleExit();
      return;
    }
    if (destination === "results" && !result) return;
    setScreen(destination);
    setActiveNav(destination);
  };

  const toggleMarked = (questionId) => {
    setMarked((previous) => previous.includes(questionId)
      ? previous.filter((id) => id !== questionId)
      : [...previous, questionId]);
  };

  const goToResults = () => {
    if (answeredCount < attemptQuestions.length && !window.confirm(`You have ${attemptQuestions.length - answeredCount} unanswered question${attemptQuestions.length - answeredCount === 1 ? "" : "s"}. Submit this attempt?`)) {
      return;
    }
    finishAttempt(false);
  };

  const retry = () => {
    if (!result) return;
    const matchingTopic = topics.find((topic) => topic.name === result.topicName);
    startAttempt({ modeOverride: result.mode, topicOverride: matchingTopic?.id ?? "all" });
  };

  const recentAttempts = useMemo(() => attempts.slice(0, 4), [attempts]);
  const signOut = async () => {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) {
      console.error("Could not sign out.", error);
      setAccountError("We couldn't sign you out. Please try again.");
      return;
    }
    setAccountError("");
  };

  if (authLoading) {
    return <AuthScreen loading loadingMessage="Checking your account" />;
  }

  if (!isSupabaseConfigured || !user) {
    return <AuthScreen
      configured={isSupabaseConfigured}
      startupError={authStartupError}
      onClearStartupError={() => setAuthStartupError("")}
    />;
  }

  if (profileLoading) {
    return <AuthScreen loading loadingMessage="Verifying your account access" />;
  }

  if (profileError || !account?.isActive) {
    return <AccessGate message={profileError || "Your learner account is paused. Contact an administrator to restore access."} onSignOut={signOut} />;
  }

  if (bankLoading) {
    return <AuthScreen loading loadingMessage="Loading the protected question bank" />;
  }

  return (
    <div className={`app-shell ${screen === "quiz" ? "quiz-shell" : ""}`}>
      {screen === "quiz" ? (
        <QuizScreen
          question={currentQuestion}
          index={currentIndex}
          questions={attemptQuestions}
          answers={answers}
          marked={marked}
          secondsLeft={secondsLeft}
          mode={mode}
          onAnswer={(questionId, answer) => setAnswers((previous) => ({ ...previous, [questionId]: answer }))}
          onMark={toggleMarked}
          onGoTo={setCurrentIndex}
          onPrevious={() => setCurrentIndex((index) => Math.max(0, index - 1))}
          onNext={() => setCurrentIndex((index) => Math.min(attemptQuestions.length - 1, index + 1))}
          onFinish={goToResults}
          onExit={handleExit}
          onSignOut={signOut}
        />
      ) : (
        <>
          <aside className="sidebar">
            <Brand />
            <div className="nav-label">MENU</div>
            <nav className="side-nav" aria-label="Main navigation">
              <button className={activeNav === "home" ? "nav-item active" : "nav-item"} onClick={() => handleNavigation("home")}><Icon name="home" /> Dashboard</button>
              <button className={activeNav === "practice" ? "nav-item active" : "nav-item"} onClick={() => { setActiveNav("practice"); setScreen("home"); window.setTimeout(() => document.getElementById("practice-setup")?.scrollIntoView({ behavior: "smooth" }), 0); }}><Icon name="practice" /> Practice</button>
              <button className={activeNav === "feedback" ? "nav-item active" : "nav-item"} onClick={() => { setActiveNav("feedback"); setScreen("home"); window.setTimeout(() => document.getElementById("feedback-section")?.scrollIntoView({ behavior: "smooth" }), 0); }}><Icon name="message" /> Feedback</button>
              <button className={activeNav === "results" ? "nav-item active" : "nav-item"} onClick={() => handleNavigation("results")} disabled={!result}><Icon name="chart" /> My results</button>
              {account.role === "admin" && <button className={activeNav === "admin" ? "nav-item active" : "nav-item"} onClick={() => handleNavigation("admin")}><Icon name="admin" /> Admin console</button>}
            </nav>
            <div className="sidebar-bottom">
              <div className="sidebar-note-icon"><Icon name="book" size={18} /></div>
              <strong>Small steps add up.</strong>
              <p>A little practice today can make exam day feel familiar.</p>
            </div>
            <div className="sidebar-footer">TRCN PROFESSIONAL QUALIFYING EXAM</div>
          </aside>
          <main className="main-content">
            {screen === "admin" && account.role === "admin" ? (
              <Suspense fallback={<div className="admin-loading"><span className="auth-spinner" /> Loading admin console…</div>}>
                <AdminPanel
                  supabase={supabase}
                  adminUserId={user.id}
                  email={user.email}
                  questions={questionBank}
                  onQuestionsChanged={setQuestionBank}
                  onSignOut={signOut}
                />
              </Suspense>
            ) : screen === "results" && result ? (
              <ResultsScreen
                result={result}
                questionList={attemptQuestions}
                showAllReview={showAllReview}
                setShowAllReview={setShowAllReview}
                saveError={saveError}
                savingAttempt={savingAttempt}
                onHome={() => handleNavigation("home")}
                onRetry={retry}
                onSignOut={signOut}
                accountError={accountError}
              />
            ) : (
              <Dashboard
                activeNav={activeNav}
                mode={mode}
                setMode={setMode}
                selectedTopic={selectedTopic}
                setSelectedTopic={setSelectedTopic}
                practiceCount={practiceCount}
                setPracticeCount={setPracticeCount}
                topicCount={topicCount}
                questionCount={questionBank.length}
                topicCounts={Object.fromEntries(topics.map((topic) => [topic.id, getTopicQuestionCount(topic.id, questionBank)]))}
                topicName={topicName}
                attempts={attempts}
                bestScore={bestScore}
                recentAttempts={recentAttempts}
                historyError={historyError}
                historyLoading={historyLoading}
                bankError={bankError}
                accountError={accountError}
                startingAttempt={startingAttempt}
                email={user.email}
                userId={user.id}
                supabase={supabase}
                onSelectAttempt={(attempt) => {
                  setResult(attempt);
                  const bankById = new Map(questionBank.map((question) => [question.id, question]));
                  setAttemptQuestions(attempt.attemptQuestions ?? attempt.questionIds.map((id) => bankById.get(id)).filter(Boolean));
                  setActiveNav("results");
                  setScreen("results");
                }}
                onStart={startAttempt}
                onOpenResults={() => handleNavigation("results")}
                onSignOut={signOut}
              />
            )}
          </main>
        </>
      )}
    </div>
  );
}

function AccessGate({ message, onSignOut }) {
  return (
    <main className="access-gate-page">
      <div className="access-gate-card">
        <Brand />
        <span className="section-kicker">ACCOUNT ACCESS</span>
        <h1>We can’t open your workspace yet.</h1>
        <p role="alert">{message}</p>
        <button className="button button-outline" onClick={onSignOut}>Sign out</button>
      </div>
    </main>
  );
}

function AuthScreen({ configured = true, loading = false, loadingMessage = "Please wait", startupError = "", onClearStartupError = () => {} }) {
  const [view, setView] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [canResendConfirmation, setCanResendConfirmation] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const changeView = (nextView) => {
    setView(nextView);
    setError("");
    setNotice("");
    setCanResendConfirmation(false);
    onClearStartupError();
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!supabase || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    onClearStartupError();
    try {
      if (view === "signup") {
        const { data, error: signUpError } = await supabase.auth.signUp({ email: email.trim(), password });
        if (signUpError) throw signUpError;
        if (!data.session) {
          setNotice("Account created. Check your email for a confirmation link, then return here to sign in.");
        }
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (signInError) throw signInError;
      }
    } catch (requestError) {
      console.error(`Could not ${view === "signup" ? "create learner account" : "sign in learner"}.`, requestError);
      setError(requestError.message || "Authentication failed. Please try again.");
      setCanResendConfirmation(view === "login" && /email not confirmed/i.test(requestError.message || ""));
    } finally {
      setBusy(false);
    }
  };

  const resendConfirmation = async () => {
    if (!supabase || resending || !email.trim()) return;
    setResending(true);
    setError("");
    setNotice("");
    try {
      const { error: resendError } = await supabase.auth.resend({
        type: "signup",
        email: email.trim(),
        options: { emailRedirectTo: window.location.origin },
      });
      if (resendError) throw resendError;
      setNotice("A new confirmation email was sent. Open the newest message; older links may have expired.");
      setCanResendConfirmation(false);
    } catch (resendError) {
      console.error("Could not resend learner confirmation email.", resendError);
      setError(resendError.message || "We couldn't resend the confirmation email. Please try again.");
    } finally {
      setResending(false);
    }
  };

  return (
    <main className="auth-page">
      <section className="auth-showcase">
        <Brand />
        <div className="auth-promise">
          <span className="eyebrow"><span className="eyebrow-dot" /> YOUR NEXT STEP STARTS HERE</span>
          <h1>Make room<br />for <span>what you can do.</span></h1>
          <p>Sign in to practise for the TRCN Professional Qualifying Examination and keep your progress with you.</p>
        </div>
        <div className="auth-illustration" aria-hidden="true">
          <div className="auth-orbit" />
          <div className="auth-paper"><span className="paper-mark"><Icon name="check" size={23} /></span><strong>One question<br />at a time.</strong><i /><i /><i /></div>
          <span className="auth-spark auth-spark-one">✦</span><span className="auth-spark auth-spark-two">✳</span>
        </div>
        <div className="auth-showcase-footer">BUILT FOR STEADY PROGRESS</div>
      </section>
      <section className="auth-form-side">
        <div className="auth-form-wrap">
          {loading ? (
            <div className="auth-loading"><span className="auth-spinner" /><h2>{loadingMessage}</h2><p>Please wait while we securely restore your session.</p></div>
          ) : !configured ? (
            <div className="auth-setup">
              <span className="auth-icon"><Icon name="book" size={22} /></span>
              <span className="section-kicker">BACKEND SETUP NEEDED</span>
              <h2>Connect your Supabase project</h2>
              <p>Login is enabled after you add your Supabase project settings. The CBT remains locked until the backend is configured.</p>
              <ol>
                <li>Create a project at <a href="https://supabase.com/dashboard" target="_blank" rel="noreferrer">supabase.com</a>.</li>
                <li>Copy <code>.env.example</code> to <code>.env.local</code> and add your project URL and public anon/publishable key.</li>
                <li>Run <code>supabase/schema.sql</code>, then <code>supabase/seed.sql</code>, in the Supabase SQL Editor.</li>
                <li>Enable email/password sign-in in Supabase, then restart the app.</li>
              </ol>
              <p className="auth-security-note">Never put a Supabase service-role key in the browser app.</p>
            </div>
          ) : (
            <>
              <div className="auth-form-heading">
                <span className="section-kicker">{view === "signup" ? "YOUR STUDY JOURNEY STARTS HERE" : "WELCOME BACK"}</span>
                <h2>{view === "signup" ? "Create your account" : "Sign in to TRCN Prep"}</h2>
                <p>{view === "signup" ? "Create an account to access the CBT and save your results." : "Your practice and results are waiting for you."}</p>
              </div>
              <form className="auth-form" onSubmit={submit}>
                <label htmlFor="auth-email">Email address</label>
                <input id="auth-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required />
                <div className="password-label"><label htmlFor="auth-password">Password</label>{view === "signup" && <span>At least 8 characters</span>}</div>
                <input id="auth-password" type="password" autoComplete={view === "signup" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" minLength={view === "signup" ? 8 : undefined} required />
                {(error || startupError) && <p className="auth-error" role="alert">{error || startupError}</p>}
                {canResendConfirmation && <button className="auth-resend" type="button" onClick={resendConfirmation} disabled={resending}>{resending ? "Sending…" : "Resend confirmation email"}</button>}
                {notice && <p className="auth-notice" role="status">{notice}</p>}
                <button className="button button-primary auth-submit" type="submit" disabled={busy}>{busy ? "Please wait…" : view === "signup" ? "Create account" : "Sign in"} {!busy && <Icon name="arrow" size={17} />}</button>
              </form>
              <p className="auth-switch">{view === "signup" ? "Already have an account?" : "New to TRCN Prep?"} <button type="button" onClick={() => changeView(view === "signup" ? "login" : "signup")}>{view === "signup" ? "Sign in" : "Create an account"}</button></p>
              <p className="auth-privacy">Your account is for accessing practice and saving your own results.</p>
            </>
          )}
        </div>
        <footer className="auth-mobile-footer">Questions are original practice material, not official TRCN questions.</footer>
      </section>
    </main>
  );
}

function Dashboard({ activeNav, mode, setMode, selectedTopic, setSelectedTopic, practiceCount, setPracticeCount, topicCount, questionCount, topicCounts, topicName, attempts, bestScore, recentAttempts, historyError, historyLoading, bankError, accountError, startingAttempt, email, userId, supabase, onStart, onOpenResults, onSelectAttempt, onSignOut }) {
  const [feedbackCategory, setFeedbackCategory] = useState("suggestion");
  const [feedbackMessage, setFeedbackMessage] = useState("");
  const [feedbackSending, setFeedbackSending] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");
  const [feedbackNotice, setFeedbackNotice] = useState("");
  const examSettings = getExamSettings(selectedTopic, topicCount);
  const populatedTopicCount = Object.values(topicCounts).filter((count) => count > 0).length;

  const submitFeedback = async (event) => {
    event.preventDefault();
    if (feedbackSending) return;
    const message = feedbackMessage.trim();
    if (message.length < 3) {
      setFeedbackError("Please enter at least 3 characters of feedback.");
      return;
    }

    setFeedbackSending(true);
    setFeedbackError("");
    setFeedbackNotice("");
    try {
      const { error } = await supabase.from("app_feedback").insert({
        user_id: userId,
        category: feedbackCategory,
        message,
      });
      if (error) throw error;
      setFeedbackMessage("");
      setFeedbackNotice("Thanks for your feedback. It has been sent to the app admin.");
    } catch (error) {
      console.error("Could not submit app feedback.", error);
      setFeedbackError("Your feedback could not be sent. Please try again or contact the app admin.");
    } finally {
      setFeedbackSending(false);
    }
  };

  return (
    <>
      <header className="topbar">
        <div className="breadcrumb"><span>Workspace</span><span className="crumb-slash">/</span><strong>{activeNav === "practice" ? "Practice" : "Dashboard"}</strong></div>
        <div className="topbar-right"><span className="account-email">{email}</span><button className="signout-button" onClick={onSignOut}>Sign out</button></div>
      </header>
      <div className="dashboard-wrap">
        <section className="welcome-row">
          <div>
            <div className="eyebrow"><span className="eyebrow-dot" /> YOUR NEXT STEP STARTS HERE</div>
            <h1>Build confidence,<br /><span>one question at a time.</span></h1>
            <p className="welcome-copy">Get exam-ready with focused practice across the key areas of the TRCN Professional Qualifying Examination.</p>
            <button className="button button-primary hero-button" onClick={() => document.getElementById("practice-setup")?.scrollIntoView({ behavior: "smooth" })}>Start practising <Icon name="arrow" size={18} /></button>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="art-glow" />
            <div className="art-card art-card-back"><span>LEARN</span><i>✳</i></div>
            <div className="art-card art-card-front"><div className="art-check"><Icon name="check" size={24} /></div><strong>Every question<br />moves you forward.</strong><div className="art-lines"><i /><i /><i /></div><span className="art-tag">YOUR JOURNEY</span></div>
            <div className="art-sparkle sparkle-one">✦</div><div className="art-sparkle sparkle-two">✳</div>
          </div>
        </section>

        <section className="stats-grid" aria-label="Your practice statistics">
          <StatCard icon="practice" label="Questions in bank" value={String(questionCount)} detail={`Across ${populatedTopicCount} populated topics`} tone="blue" />
          <StatCard icon="chart" label="Attempts completed" value={String(attempts.length)} detail={attempts.length ? "Keep building your rhythm" : "Your first one is waiting"} tone="orange" />
          <StatCard icon="check" label="Personal best" value={bestScore === null ? "—" : `${bestScore}%`} detail={bestScore === null ? "Complete a practice to set one" : "Your highest score so far"} tone="green" />
        </section>

        {historyError && <div className="storage-warning" role="alert">{historyError}</div>}
        {bankError && <div className="storage-warning" role="alert">{bankError}</div>}
        {accountError && <div className="storage-warning" role="alert">{accountError}</div>}

        <section className="practice-section" id="practice-setup">
          <div className="section-heading">
            <div><span className="section-kicker">MAKE IT COUNT</span><h2>Choose your practice</h2><p>Pick a focus and find your flow.</p></div>
            <span className="question-bank-total"><span className="online-dot" /> {questionCount} QUESTIONS IN YOUR BANK</span>
          </div>
          <div className="setup-grid">
            <div className="setup-main">
              <div className="setup-label"><span className="step-number">01</span><div><strong>Choose a topic</strong><small>What would you like to work on?</small></div></div>
              <div className="topic-grid">
                <button className={`topic-option all-topic ${selectedTopic === "all" ? "selected" : ""}`} onClick={() => setSelectedTopic("all")} aria-pressed={selectedTopic === "all"}>
                  <span className="topic-icon topic-all"><Icon name="book" /></span><span className="topic-label"><strong>All topics</strong><small>{mode === "exam" ? "Mixed-topic mock exam" : "Explore everything"}</small></span><span className="topic-qty">{questionCount}</span>
                </button>
                {topics.map((topic) => (
                  <button key={topic.id} className={`topic-option ${selectedTopic === topic.id ? "selected" : ""}`} onClick={() => setSelectedTopic(topic.id)} aria-pressed={selectedTopic === topic.id} disabled={topicCounts[topic.id] === 0} title={topicCounts[topic.id] === 0 ? "No questions are available in this topic yet." : undefined}>
                    <span className={`topic-icon topic-${topic.color}`}><span>{topic.id === "professional" ? "✦" : topic.id === "psychology" ? "◉" : topic.id === "curriculum" ? "▤" : topic.id === "assessment" ? "✓" : topic.id === "general" ? "G" : "⌂"}</span></span>
                    <span className="topic-label"><strong>{topic.shortName}</strong><small>{topic.description ?? (topicCounts[topic.id] === 0 ? "No questions yet" : topic.name)}</small></span><span className="topic-qty">{topicCounts[topic.id] ?? 0}</span>
                  </button>
                ))}
              </div>

              <div className="setup-label mode-label"><span className="step-number">02</span><div><strong>Pick your pace</strong><small>Learn as you go or take a timed test.</small></div></div>
              <div className="mode-grid">
                <button className={`mode-card ${mode === "practice" ? "mode-selected" : ""}`} onClick={() => setMode("practice")} aria-pressed={mode === "practice"}>
                  <span className="mode-icon mode-study"><Icon name="book" /></span><span className="mode-text"><strong>Study mode</strong><small>Get instant feedback and explanations.</small></span><span className="radio-dot">{mode === "practice" && <i />}</span>
                </button>
                <button className={`mode-card ${mode === "exam" ? "mode-selected" : ""}`} onClick={() => setMode("exam")} aria-pressed={mode === "exam"}>
                  <span className="mode-icon mode-exam"><Icon name="clock" /></span><span className="mode-text"><strong>Timed exam</strong><small>{selectedTopic === "all" ? (topicCount < MIXED_EXAM_QUESTION_COUNT ? `The 50-question mock needs ${MIXED_EXAM_QUESTION_COUNT} active questions; ${topicCount} available.` : "50 random questions across all topics · 1 hour.") : `${topicCount} random questions · 72 sec per question.`}</small></span><span className="radio-dot">{mode === "exam" && <i />}</span>
                </button>
              </div>
              {mode === "practice" && (
                <div className="question-count-row">
                  <span>Questions this round</span>
                  <div className="count-selector" aria-label="Questions this round">
                    {[10, 20].map((count) => <button key={count} className={practiceCount === count ? "count-active" : ""} onClick={() => setPracticeCount(count)}>{count}</button>)}
                  </div>
                </div>
              )}
            </div>
            <aside className="start-card">
              <div className="start-card-top"><span className="start-card-icon"><Icon name={mode === "exam" ? "clock" : "book"} /></span><span className="start-card-label">READY WHEN YOU ARE</span></div>
              <h3>{mode === "exam" ? "Your exam, your moment." : "Make today count."}</h3>
              <p>{mode === "exam" ? "One question at a time. Your timed exam will submit when the clock runs out." : "A focused round is a great way to build momentum."}</p>
              <div className="session-summary"><div><span>TOPIC</span><strong>{topicName}</strong></div><div><span>QUESTIONS</span><strong>{mode === "exam" ? examSettings.questionCount : Math.min(practiceCount, topicCount)}</strong></div><div><span>TIME</span><strong>{mode === "exam" ? formatTime(examSettings.durationSeconds) : "No limit"}</strong></div></div>
              <button className="button button-dark start-button" onClick={onStart} disabled={topicCount === 0 || (mode === "exam" && selectedTopic === "all" && topicCount < MIXED_EXAM_QUESTION_COUNT) || Boolean(bankError) || startingAttempt}>{startingAttempt ? "Checking access…" : "Begin session"} {!startingAttempt && <Icon name="arrow" size={18} />}</button>
              <div className="start-card-foot"><Icon name="check" size={16} /> Your progress is saved to your account</div>
            </aside>
          </div>
        </section>

        <section className="recent-section">
          <div className="recent-head"><div><span className="section-kicker">KEEP YOUR MOMENTUM</span><h2>Recent sessions</h2></div>{attempts.length > 0 && <button className="text-button" onClick={onOpenResults}>View latest result <Icon name="arrow" size={16} /></button>}</div>
          {historyLoading ? (
            <div className="empty-sessions"><span className="empty-icon"><Icon name="clock" /></span><div><strong>Loading your saved sessions</strong><p>Your account history will appear here shortly.</p></div></div>
          ) : recentAttempts.length === 0 ? (
            <div className="empty-sessions"><span className="empty-icon"><Icon name="chart" /></span><div><strong>Your learning journey starts here</strong><p>Finish a practice session and your results will appear here.</p></div><button className="text-button" onClick={() => document.getElementById("practice-setup")?.scrollIntoView({ behavior: "smooth" })}>Choose a practice <Icon name="arrow" size={16} /></button></div>
          ) : (
            <div className="recent-list">{recentAttempts.map((attempt, index) => <button className="recent-item recent-item-button" onClick={() => onSelectAttempt(attempt)} key={`${attempt.date}-${index}`}><span className="recent-check"><Icon name="check" size={16} /></span><span className="recent-title"><strong>{attempt.topicName}</strong><small>{new Date(attempt.date).toLocaleDateString(undefined, { month: "short", day: "numeric" })} · {attempt.total} questions</small></span><span className="recent-mode">{attempt.mode === "exam" ? "Timed exam" : "Study mode"}</span><strong className={attempt.percentage >= 70 ? "score-good" : "score-low"}>{attempt.percentage}%</strong></button>)}</div>
          )}
        </section>
        <section className="feedback-section" id="feedback-section">
          <div className="recent-head"><div><span className="section-kicker">HELP US IMPROVE</span><h2>Feedback on the app</h2></div></div>
          <form className="feedback-form" onSubmit={submitFeedback}>
            <p>Your feedback will be sent privately to the app admin.</p>
            <label htmlFor="feedback-category">What is your feedback about?</label>
            <select id="feedback-category" value={feedbackCategory} onChange={(event) => setFeedbackCategory(event.target.value)}>
              <option value="suggestion">Suggestion</option>
              <option value="bug">Problem or error</option>
              <option value="other">Other feedback</option>
            </select>
            <label htmlFor="feedback-message">Your feedback</label>
            <textarea id="feedback-message" value={feedbackMessage} onChange={(event) => setFeedbackMessage(event.target.value)} placeholder="Tell us what is working well or what could be improved…" minLength={3} maxLength={3000} rows={5} required />
            <div className="feedback-form-footer"><small>{feedbackMessage.length}/3000 characters</small><button className="button button-primary" type="submit" disabled={feedbackSending}>{feedbackSending ? "Sending…" : "Send feedback"}</button></div>
            {feedbackError && <p className="feedback-error" role="alert">{feedbackError}</p>}
            {feedbackNotice && <p className="feedback-notice" role="status">{feedbackNotice}</p>}
          </form>
        </section>
        <footer className="page-footer"><span>Made for steady progress.</span><span>Practice content is for revision and is not an official TRCN publication.</span></footer>
      </div>
    </>
  );
}

function StatCard({ icon, label, value, detail, tone }) {
  return <div className="stat-card"><span className={`stat-icon stat-${tone}`}><Icon name={icon} /></span><div className="stat-copy"><span>{label}</span><strong>{value}</strong><small>{detail}</small></div></div>;
}

function QuizScreen({ question, index, questions: attemptQuestions, answers, marked, secondsLeft, mode, onAnswer, onMark, onGoTo, onPrevious, onNext, onFinish, onExit, onSignOut }) {
  if (!question) return null;
  const chosen = answers[question.id];
  const reveal = mode === "practice" && chosen !== undefined;
  const currentTopic = topics.find((topic) => topic.id === question.topic);
  const answeredCount = Object.keys(answers).length;

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key >= "1" && event.key <= "4" && !event.ctrlKey && !event.metaKey) {
        onAnswer(question.id, Number(event.key) - 1);
      }
      if (event.key === "ArrowRight") onNext();
      if (event.key === "ArrowLeft") onPrevious();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onAnswer, onNext, onPrevious, question.id]);

  return (
    <div className="exam-layout">
      <header className="exam-header">
        <button className="exit-button" onClick={onExit}><Icon name="close" size={18} /><span>Exit session</span></button>
        <Brand compact />
        <div className="exam-header-actions"><button className="exam-signout" onClick={onSignOut}>Sign out</button><div className={`exam-timer ${mode === "exam" && secondsLeft < 300 ? "timer-low" : ""}`}><Icon name="clock" size={17} /><span>{mode === "exam" ? formatTime(secondsLeft) : "Study mode"}</span></div></div>
      </header>
      <div className="exam-body">
        <aside className="question-sidebar">
          <div className="question-sidebar-head"><span>YOUR QUESTIONS</span><strong>{String(index + 1).padStart(2, "0")} <i>/</i> {String(attemptQuestions.length).padStart(2, "0")}</strong></div>
          <div className="question-grid">
            {attemptQuestions.map((item, questionIndex) => {
              const isAnswered = answers[item.id] !== undefined;
              const isMarked = marked.includes(item.id);
              return <button key={item.id} className={`question-number ${questionIndex === index ? "question-current" : ""} ${isAnswered ? "question-answered" : ""} ${isMarked ? "question-marked" : ""}`} onClick={() => onGoTo(questionIndex)} aria-label={`Question ${questionIndex + 1}${isAnswered ? ", answered" : ""}${isMarked ? ", marked for review" : ""}`} aria-current={questionIndex === index ? "step" : undefined}>{questionIndex + 1}</button>;
            })}
          </div>
          <div className="question-legend"><span><i className="legend-current" />Current</span><span><i className="legend-answered" />Answered</span><span><i className="legend-marked" />Review</span></div>
          <div className="exam-sidebar-progress"><div><span>COMPLETION</span><strong>{answeredCount}/{attemptQuestions.length}</strong></div><div className="progress-track"><i style={{ width: `${(answeredCount / attemptQuestions.length) * 100}%` }} /></div></div>
          <button className="sidebar-submit" onClick={onFinish}>Finish session <Icon name="arrow" size={17} /></button>
        </aside>
        <main className="question-main">
          <div className="question-main-top"><span className={`topic-pill topic-pill-${currentTopic?.color ?? "blue"}`}>{currentTopic?.name}</span><span className="question-index-label">QUESTION {String(index + 1).padStart(2, "0")} OF {String(attemptQuestions.length).padStart(2, "0")}</span></div>
          <div className="question-progress"><i style={{ width: `${((index + 1) / attemptQuestions.length) * 100}%` }} /></div>
          <div className="question-content">
            <h1>{question.prompt}</h1>
            <p className="answer-instruction">Choose the best answer <span>· Select one option</span></p>
            <div className="answer-list">
              {question.options.map((option, optionIndex) => {
                const isChosen = chosen === optionIndex;
                let stateClass = isChosen ? "answer-selected" : "";
                if (reveal && optionIndex === question.answer) stateClass = "answer-correct";
                else if (reveal && isChosen && optionIndex !== question.answer) stateClass = "answer-incorrect";
                return (
                  <button key={option} className={`answer-option ${stateClass}`} onClick={() => onAnswer(question.id, optionIndex)} aria-pressed={isChosen}>
                    <span className="answer-letter">{String.fromCharCode(65 + optionIndex)}</span><span className="answer-copy">{option}</span>
                    {reveal && optionIndex === question.answer && <span className="answer-status"><Icon name="check" size={18} /></span>}
                    {!reveal && <span className="answer-radio">{isChosen && <i />}</span>}
                  </button>
                );
              })}
            </div>
            {reveal && <div className={`explanation-panel ${chosen === question.answer ? "explanation-right" : "explanation-wrong"}`}><span className="explanation-icon"><Icon name={chosen === question.answer ? "check" : "book"} size={18} /></span><div><strong>{chosen === question.answer ? "That's right!" : "Not quite — here's why"}</strong><p>{question.explanation}</p></div></div>}
            <div className="question-controls">
              <button className="button button-outline" onClick={onPrevious} disabled={index === 0}><Icon name="back" size={17} /> Previous</button>
              <button className={`mark-button ${marked.includes(question.id) ? "marked-active" : ""}`} onClick={() => onMark(question.id)} aria-pressed={marked.includes(question.id)}><Icon name="bookmark" size={17} /> {marked.includes(question.id) ? "Marked for review" : "Mark for review"}</button>
              {index === attemptQuestions.length - 1
                ? <button className="button button-primary" onClick={onFinish}>Finish session <Icon name="arrow" size={17} /></button>
                : <button className="button button-dark" onClick={onNext}>Next question <Icon name="arrow" size={17} /></button>}
            </div>
            <div className="keyboard-hint">TIP <span>Use the number keys 1–4 to select an answer, and arrow keys to navigate.</span></div>
          </div>
        </main>
      </div>
    </div>
  );
}

function ResultsScreen({ result, questionList, showAllReview, setShowAllReview, saveError, savingAttempt, email, onHome, onRetry, onSignOut, accountError }) {
  const missed = questionList.filter((question) => result.answers[question.id] !== question.answer);
  const review = showAllReview ? questionList : missed;
  const correctLabel = result.percentage >= 80 ? "Excellent work." : result.percentage >= 60 ? "A strong start." : "Keep building your confidence.";

  return (
    <>
      <header className="topbar"><div className="breadcrumb"><span>Workspace</span><span className="crumb-slash">/</span><strong>Session results</strong></div><div className="topbar-right"><span className="account-email">{email}</span><button className="signout-button" onClick={onSignOut}>Sign out</button></div></header>
      <div className="results-wrap">
        {savingAttempt && <div className="auth-notice" role="status">Saving your result to your account…</div>}
        {saveError && <div className="storage-warning" role="alert">{saveError}</div>}
        {accountError && <div className="storage-warning" role="alert">{accountError}</div>}
        <div className="results-heading"><span className="eyebrow"><span className="eyebrow-dot" /> SESSION COMPLETE</span><h1>{correctLabel}</h1><p>Every attempt is a chance to learn something new.</p></div>
        <section className="results-summary">
          <div className="score-panel"><div className="score-ring" style={{ "--score": `${result.percentage * 3.6}deg` }}><div><strong>{result.percentage}<small>%</small></strong><span>YOUR SCORE</span></div></div><div className="score-detail"><strong>{result.correct} <span>out of</span> {result.total}</strong><small>answers correct</small><span className="result-mode-pill">{result.mode === "exam" ? "Timed exam" : "Study mode"} · {result.topicName}</span></div></div>
          <div className="result-stats"><div><span className="result-stat-icon stat-blue"><Icon name="check" /></span><div><small>Correct answers</small><strong>{result.correct} <i>/ {result.total}</i></strong></div></div><div><span className="result-stat-icon stat-orange"><Icon name="close" /></span><div><small>Questions to revisit</small><strong>{missed.length} <i>questions</i></strong></div></div><div><span className="result-stat-icon stat-green"><Icon name="clock" /></span><div><small>Time used</small><strong>{formatTime(result.timeSpent)} <i>{result.timedOut ? "· time ended" : ""}</i></strong></div></div></div>
        </section>
        <section className="topic-results"><div className="recent-head"><div><span className="section-kicker">SEE HOW YOU DID</span><h2>Topic breakdown</h2></div><span className="question-bank-total">A SNAPSHOT OF THIS SESSION</span></div>
          <div className="topic-result-list">{result.topicResults.map((topic) => <div className="topic-result-row" key={topic.id}><span className={`topic-mini-dot dot-${topic.color}`} /><strong>{topic.name}</strong><div className="topic-result-track"><i className={`bar-${topic.color}`} style={{ width: `${topic.total ? (topic.correct / topic.total) * 100 : 0}%` }} /></div><span className="topic-result-score">{topic.correct}<i> / {topic.total}</i></span></div>)}</div>
        </section>
        <section className="review-section"><div className="recent-head"><div><span className="section-kicker">LEARN FROM EVERY ANSWER</span><h2>Review your answers</h2></div><button className="text-button" onClick={() => setShowAllReview(!showAllReview)}>{showAllReview ? "Show missed only" : "Review all answers"} <Icon name="arrow" size={16} /></button></div>
          {review.length === 0 ? <div className="perfect-message"><span className="recent-check"><Icon name="check" /></span><strong>Perfect round — every answer is correct.</strong></div> : <div className="review-list">{review.map((question, index) => {
            const userAnswer = result.answers[question.id];
            const isCorrect = userAnswer === question.answer;
            return <article className="review-card" key={question.id}><div className="review-card-head"><span className={`review-result ${isCorrect ? "review-good" : "review-bad"}`}><Icon name={isCorrect ? "check" : "close"} size={15} />{isCorrect ? "Correct" : "Review"}</span><span className="review-topic">{topics.find((topic) => topic.id === question.topic)?.name} · Question {index + 1}</span></div><h3>{question.prompt}</h3><div className="review-answers"><p className={isCorrect ? "review-answer-correct" : "review-answer-wrong"}><span>Your answer</span>{userAnswer === undefined ? "Not answered" : question.options[userAnswer]}</p>{!isCorrect && <p className="review-answer-correct"><span>Best answer</span>{question.options[question.answer]}</p>}</div><p className="review-explanation">{question.explanation}</p></article>;
          })}</div>}
        </section>
        <div className="results-actions"><button className="button button-outline" onClick={onHome}><Icon name="back" size={17} /> Dashboard</button><button className="button button-primary" onClick={onRetry}>Try another round <Icon name="arrow" size={17} /></button></div>
        <footer className="page-footer"><span>Made for steady progress.</span><span>Questions are original practice material, not official TRCN questions.</span></footer>
      </div>
    </>
  );
}

export default App;
