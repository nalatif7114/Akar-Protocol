import { AlertTriangle, ArrowRight, CheckCircle2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
  auditLpj,
  getLpjFixtures,
  type LpjAuditRequest,
  type LpjAuditResponse,
  type LpjFixture,
} from "../api";
import { appConfig } from "../config";
import type { WalletState } from "../hooks/useWallet";
import { ABI_INTERFACES, getVaultContract } from "../lib/contracts";
import {
  bigintToJsonNumber,
  decodeContractError,
  errorMessage,
  formatIdrxInput,
  formatTimestamp,
  parseIdrxToBase,
  parseSafeIntegerInput,
  riskTierLabel,
  riskTierTone,
  shortStatusReason,
} from "../lib/format";
import type { DashboardTab, RiskTier } from "../types";
import { Badge, EmptyState, HashLine, Notice, Panel, Spinner, SubCard } from "./ui";

interface RabDraft {
  category: string;
  description: string;
  maxAmount: string;
}

interface ExpenseDraft {
  description: string;
  category: string;
  amount: string;
}

interface AuditFormState {
  programId: string;
  milestoneId: string;
  nonce: string;
  deadlineSeconds: string;
  rabItems: RabDraft[];
  expenses: ExpenseDraft[];
  notes: string;
}

const FIXTURE_SUMMARIES: Record<string, string> = {
  lpj_low_risk: "Sesuai RAB, tanpa duplikasi.",
  lpj_medium_risk: "Melebihi pagu, ada duplikasi.",
  lpj_high_risk: "Hiburan, tunai tanpa nota.",
};

function fixtureSummary(fixture: LpjFixture): string {
  return FIXTURE_SUMMARIES[fixture.id] ?? fixture.description;
}

function fallbackForm(): AuditFormState {
  return {
    programId: "1",
    milestoneId: "0",
    nonce: "0",
    deadlineSeconds: "3600",
    rabItems: [
      { category: "pembibitan", description: "Pembibitan bibit mangrove", maxAmount: "20" },
    ],
    expenses: [
      { description: "Pembelian bibit mangrove", category: "pembibitan", amount: "15" },
    ],
    notes: "Laporan pertanggungjawaban tahap pertama.",
  };
}

function fixtureToForm(fixture: LpjFixture): AuditFormState {
  const request = fixture.request;
  return {
    programId: String(request.programId),
    milestoneId: String(request.milestoneId),
    nonce: String(request.nonce),
    deadlineSeconds: String(request.deadlineSeconds ?? 3600),
    rabItems: request.rabItems.map((item) => ({
      category: item.category,
      description: item.description,
      maxAmount: formatIdrxInput(BigInt(item.maxAmount)),
    })),
    expenses: request.expenses.map((item) => ({
      description: item.description,
      category: item.category ?? "",
      amount: formatIdrxInput(BigInt(item.amount)),
    })),
    notes: Array.isArray(request.notes) ? request.notes.join("\n") : (request.notes ?? ""),
  };
}

function buildLpjPayload(form: AuditFormState): LpjAuditRequest {
  const programId = parseSafeIntegerInput(form.programId, "Program ID", { min: 1 });
  const milestoneId = parseSafeIntegerInput(form.milestoneId, "Milestone ID", { min: 0 });
  const nonce = parseSafeIntegerInput(form.nonce, "Nonce", { min: 0 });
  const deadlineSeconds = parseSafeIntegerInput(form.deadlineSeconds, "Deadline (s)", {
    min: 1,
    max: 31_536_000,
  });

  if (form.rabItems.length === 0) throw new Error("At least one RAB item is required.");
  if (form.expenses.length === 0) throw new Error("At least one expense is required.");

  const rabItems = form.rabItems.map((item, index) => {
    const category = item.category.trim();
    if (!category) throw new Error(`RAB category #${index + 1} is required.`);
    const base = parseIdrxToBase(item.maxAmount);
    if (base <= 0n) throw new Error(`RAB budget #${index + 1} must be greater than 0 IDRX.`);
    return {
      category,
      description: item.description.trim(),
      maxAmount: bigintToJsonNumber(base, `RAB budget #${index + 1}`),
    };
  });

  const expenses = form.expenses.map((item, index) => {
    const description = item.description.trim();
    if (!description) throw new Error(`Expense description #${index + 1} is required.`);
    const base = parseIdrxToBase(item.amount);
    if (base <= 0n) throw new Error(`Expense amount #${index + 1} must be greater than 0 IDRX.`);
    return {
      description,
      category: item.category.trim() || null,
      amount: bigintToJsonNumber(base, `Expense amount #${index + 1}`),
    };
  });

  return {
    programId,
    milestoneId,
    nonce,
    deadlineSeconds,
    rabItems,
    expenses,
    notes: form.notes.trim(),
    sign: true,
  };
}

export function AuditPanel({
  wallet,
  onChainChange,
  onNavigate,
}: {
  wallet: WalletState;
  onChainChange: () => void;
  onNavigate: (tab: DashboardTab) => void;
}) {
  const [fixtures, setFixtures] = useState<LpjFixture[]>([]);
  const [fixturesLoading, setFixturesLoading] = useState(true);
  const [fixturesError, setFixturesError] = useState<string | null>(null);
  const [selectedFixtureId, setSelectedFixtureId] = useState<string | null>(null);

  const [form, setForm] = useState<AuditFormState>(fallbackForm);
  const [formError, setFormError] = useState<string | null>(null);

  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [result, setResult] = useState<LpjAuditResponse | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  const loadFixtures = useCallback(async () => {
    setFixturesLoading(true);
    setFixturesError(null);
    try {
      const list = await getLpjFixtures();
      setFixtures(list);
    } catch (fixtureError) {
      setFixturesError(errorMessage(fixtureError));
      setFixtures([]);
    } finally {
      setFixturesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFixtures();
  }, [loadFixtures]);

  useEffect(() => {
    if (!selectedFixtureId && fixtures.length > 0) {
      const first = fixtures[0];
      setSelectedFixtureId(first.id);
      setForm(fixtureToForm(first));
    }
  }, [fixtures, selectedFixtureId]);

  const selectFixture = (fixture: LpjFixture) => {
    setSelectedFixtureId(fixture.id);
    setForm(fixtureToForm(fixture));
    setFormError(null);
    setAuditError(null);
    setResult(null);
    setSubmitError(null);
    setSubmitSuccess(null);
  };

  const updateRab = (index: number, patch: Partial<RabDraft>) => {
    setForm((current) => ({
      ...current,
      rabItems: current.rabItems.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item,
      ),
    }));
  };

  const updateExpense = (index: number, patch: Partial<ExpenseDraft>) => {
    setForm((current) => ({
      ...current,
      expenses: current.expenses.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item,
      ),
    }));
  };

  const handleRunAudit = async () => {
    setFormError(null);
    setAuditError(null);
    setSubmitError(null);
    setSubmitSuccess(null);
    let payload: LpjAuditRequest;
    try {
      payload = buildLpjPayload(form);
    } catch (buildError) {
      setFormError(errorMessage(buildError));
      return;
    }
    setAuditLoading(true);
    setResult(null);
    try {
      const response = await auditLpj(payload);
      setResult(response);
    } catch (auditFailure) {
      setAuditError(errorMessage(auditFailure));
    } finally {
      setAuditLoading(false);
    }
  };

  const submitDisabledReason = (() => {
    if (!result) return "Run an AI audit first.";
    if (!result.signed || !result.signature) {
      return "Attestation is unsigned. Configure the AI Auditor signer and gate address.";
    }
    if (!wallet.account) return "Connect a beneficiary wallet first.";
    if (!wallet.isCorrectChain) {
      return `Switch to ${appConfig.network.name} (${appConfig.chainId}) first.`;
    }
    if (!appConfig.addresses.vault) {
      return "Vault address is not configured in dashboard/.env.";
    }
    return null;
  })();

  const handleSubmitMilestone = async () => {
    setSubmitError(null);
    setSubmitSuccess(null);
    if (!result || !result.signed || !result.signature) {
      setSubmitError(submitDisabledReason ?? "Signature is not available.");
      return;
    }
    if (!wallet.signer || !wallet.account) {
      setSubmitError("Connect a beneficiary wallet first.");
      return;
    }
    if (!wallet.isCorrectChain) {
      setSubmitError(`Switch to ${appConfig.network.name} (${appConfig.chainId}) first.`);
      return;
    }
    if (!appConfig.addresses.vault) {
      setSubmitError("Vault address is not configured in dashboard/.env.");
      return;
    }

    setSubmitting(true);
    try {
      const attestation = result.attestation;
      const tuple = [
        BigInt(attestation.programId),
        BigInt(attestation.milestoneId),
        attestation.reportHash,
        BigInt(attestation.riskScore),
        BigInt(attestation.nonce),
        BigInt(attestation.deadline),
      ];
      const vault = getVaultContract(wallet.signer);
      const tx = await vault.submitMilestone(
        BigInt(attestation.programId),
        BigInt(attestation.milestoneId),
        tuple,
        result.signature,
      );
      await tx.wait();
      setSubmitSuccess(
        `Milestone #${attestation.milestoneId} for program #${attestation.programId} submitted on-chain.`,
      );
      onChainChange();
    } catch (submitFailure) {
      setSubmitError(decodeContractError(submitFailure, ABI_INTERFACES));
    } finally {
      setSubmitting(false);
    }
  };

  const resultTier: RiskTier | null = result?.riskTier ?? null;

  return (
    <Panel
      title="AI LPJ Auditor"
      description="Pre-audit LPJ reports against budget and sign attestations."
      actions={
        <>
          <Badge tone="neutral" title="FastAPI base URL">
            {appConfig.apiBaseUrl}
          </Badge>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadFixtures()}
            disabled={fixturesLoading}
          >
            {fixturesLoading ? <Spinner size={12} /> : <RefreshCw size={14} />}
            Refresh
          </button>
        </>
      }
    >
      <div className="audit-grid">
        <SubCard title="Expense Verification" description="Choose a fixture or edit the LPJ directly.">
          {fixturesLoading ? (
            <div className="loading-row">
              <Spinner size={15} /> Loading fixtures from ai-auditor…
            </div>
          ) : fixturesError ? (
            <Notice tone="rose">
              Failed to load fixtures: {fixturesError}
              <button type="button" className="link-btn inline-link" onClick={() => void loadFixtures()}>
                Retry
              </button>
            </Notice>
          ) : (
            <div className="fixture-list">
              {fixtures.map((fixture) => (
                <button
                  key={fixture.id}
                  type="button"
                  className={`fixture-card ${selectedFixtureId === fixture.id ? "selected" : ""}`}
                  onClick={() => selectFixture(fixture)}
                >
                  <span className="fixture-top">
                    <strong>{fixture.title}</strong>
                    <Badge tone={riskTierTone(fixture.expectedRiskTier)}>
                      {riskTierLabel(fixture.expectedRiskTier)}
                    </Badge>
                  </span>
                  <span className="fixture-desc" title={fixture.description}>
                    {fixtureSummary(fixture)}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="form-grid cols-4">
            <label className="field">
              <span className="field-label">Program ID</span>
              <input
                className="input"
                inputMode="numeric"
                value={form.programId}
                onChange={(event) => setForm((current) => ({ ...current, programId: event.target.value }))}
                disabled={auditLoading}
              />
            </label>
            <label className="field">
              <span className="field-label">Milestone ID</span>
              <input
                className="input"
                inputMode="numeric"
                value={form.milestoneId}
                onChange={(event) => setForm((current) => ({ ...current, milestoneId: event.target.value }))}
                disabled={auditLoading}
              />
            </label>
            <label className="field">
              <span className="field-label">Nonce</span>
              <input
                className="input"
                inputMode="numeric"
                value={form.nonce}
                onChange={(event) => setForm((current) => ({ ...current, nonce: event.target.value }))}
                disabled={auditLoading}
              />
            </label>
            <label className="field">
              <span className="field-label">Deadline (s)</span>
              <input
                className="input"
                inputMode="numeric"
                value={form.deadlineSeconds}
                onChange={(event) =>
                  setForm((current) => ({ ...current, deadlineSeconds: event.target.value }))
                }
                disabled={auditLoading}
              />
            </label>
          </div>

          <div className="field-group">
            <div className="field-group-head">
              <span className="field-label">Budget (RAB, IDRX)</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  setForm((current) => ({
                    ...current,
                    rabItems: [...current.rabItems, { category: "", description: "", maxAmount: "" }],
                  }))
                }
                disabled={auditLoading}
              >
                <Plus size={14} /> Add RAB
              </button>
            </div>
            <div className="draft-list">
              {form.rabItems.map((item, index) => (
                <div className="draft-row rab-row" key={index}>
                  <span className="draft-index">RAB #{index + 1}</span>
                  <input
                    className="input audit-cell-category"
                    aria-label={`RAB category #${index + 1}`}
                    placeholder="Category"
                    value={item.category}
                    onChange={(event) => updateRab(index, { category: event.target.value })}
                    disabled={auditLoading}
                  />
                  <input
                    className="input audit-cell-description"
                    aria-label={`RAB description #${index + 1}`}
                    placeholder="Description"
                    value={item.description}
                    onChange={(event) => updateRab(index, { description: event.target.value })}
                    disabled={auditLoading}
                  />
                  <input
                    className="input audit-cell-amount"
                    aria-label={`RAB budget #${index + 1} (IDRX)`}
                    placeholder="Budget IDRX"
                    inputMode="decimal"
                    value={item.maxAmount}
                    onChange={(event) => updateRab(index, { maxAmount: event.target.value })}
                    disabled={auditLoading}
                  />
                  <button
                    type="button"
                    className="icon-btn danger audit-cell-remove"
                    title="Remove RAB item"
                    aria-label={`Remove RAB item #${index + 1}`}
                    onClick={() =>
                      setForm((current) => ({
                        ...current,
                        rabItems: current.rabItems.filter((_, itemIndex) => itemIndex !== index),
                      }))
                    }
                    disabled={auditLoading || form.rabItems.length <= 1}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="field-group">
            <div className="field-group-head">
              <span className="field-label">Expenses (IDRX)</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  setForm((current) => ({
                    ...current,
                    expenses: [
                      ...current.expenses,
                      { description: "", category: "", amount: "" },
                    ],
                  }))
                }
                disabled={auditLoading}
              >
                <Plus size={14} /> Add Expense
              </button>
            </div>
            <div className="draft-list">
              {form.expenses.map((item, index) => (
                <div className="draft-row expense-row" key={index}>
                  <span className="draft-index">#{index + 1}</span>
                  <input
                    className="input audit-cell-description"
                    aria-label={`Expense description #${index + 1}`}
                    placeholder="Description"
                    value={item.description}
                    onChange={(event) => updateExpense(index, { description: event.target.value })}
                    disabled={auditLoading}
                  />
                  <input
                    className="input audit-cell-category"
                    aria-label={`Expense category #${index + 1} (optional)`}
                    placeholder="Category (optional)"
                    value={item.category}
                    onChange={(event) => updateExpense(index, { category: event.target.value })}
                    disabled={auditLoading}
                  />
                  <input
                    className="input audit-cell-amount"
                    aria-label={`Expense amount #${index + 1} (IDRX)`}
                    placeholder="Amount IDRX"
                    inputMode="decimal"
                    value={item.amount}
                    onChange={(event) => updateExpense(index, { amount: event.target.value })}
                    disabled={auditLoading}
                  />
                  <button
                    type="button"
                    className="icon-btn danger audit-cell-remove"
                    title="Remove expense"
                    aria-label={`Remove expense #${index + 1}`}
                    onClick={() =>
                      setForm((current) => ({
                        ...current,
                        expenses: current.expenses.filter((_, itemIndex) => itemIndex !== index),
                      }))
                    }
                    disabled={auditLoading || form.expenses.length <= 1}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <label className="field">
            <span className="field-label">LPJ Notes</span>
            <textarea
              className="input textarea"
              rows={3}
              value={form.notes}
              onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
              disabled={auditLoading}
            />
          </label>

          {formError ? <Notice tone="rose">{formError}</Notice> : null}
          {auditError ? <Notice tone="rose">{auditError}</Notice> : null}

          <button
            type="button"
            className="btn btn-primary btn-block"
            onClick={() => void handleRunAudit()}
            disabled={auditLoading}
          >
            {auditLoading ? <Spinner size={14} /> : null}
            {auditLoading ? "Running audit..." : "Run AI Audit"}
          </button>
        </SubCard>

        <div className="stack">
          <SubCard
            title="Attestation Output"
            description="Risk score, findings, and signed attestation."
            actions={
              <>
                {result ? (
                  <Badge tone={result.signed ? "emerald" : "amber"} dot>
                    {result.signed ? "Signed" : "Unsigned"}
                  </Badge>
                ) : null}
                {result ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onNavigate("escrow")}
                  >
                    Open Escrow <ArrowRight size={14} />
                  </button>
                ) : null}
              </>
            }
          >
            {auditLoading ? (
              <div className="loading-row">
                <Spinner size={16} /> Running AI audit…
              </div>
            ) : !result ? (
              <EmptyState title="No audit yet">
                Select a fixture or fill the form, then run an audit. Works without a wallet.
              </EmptyState>
            ) : (
              <>
                <div className={`risk-summary tier-${resultTier ?? "low"}`}>
                  <div className="score-col">
                    <span className="score-big">{result.riskScore}</span>
                    <span className="score-denom">/100</span>
                  </div>
                  <div className="risk-detail">
                    <div className="risk-badges">
                      <Badge tone={riskTierTone(result.riskTier)} dot>
                        {riskTierLabel(result.riskTier)}
                      </Badge>
                      <span className="muted-inline">Engine: {result.engineMode}</span>
                    </div>
                    <div className="risk-bar" aria-label={`Risk score ${result.riskScore} of 100`}>
                      <div
                        className={`risk-fill ${result.riskTier}`}
                        style={{ width: `${Math.min(100, Math.max(0, result.riskScore))}%` }}
                      />
                    </div>
                  </div>
                </div>

                {result.signed ? (
                  <div className="signed-line">
                    <span>Signed EIP-712 attestation.</span>
                    {result.signer ? <code>{result.signer}</code> : null}
                  </div>
                ) : (
                  <Notice tone="amber">
                    <span>
                      <strong>Unsigned:</strong>{" "}
                      {result.signingSkippedReason ??
                        "Backend returned no signature. Submitting to the vault requires a signature."}
                    </span>
                  </Notice>
                )}

                <div className="findings-block">
                  <div className="findings-head">
                    <span>Findings ({result.findings.length})</span>
                  </div>
                  {result.findings.length === 0 ? (
                    <div className="finding-ok">
                      <CheckCircle2 size={14} /> No risk findings.
                    </div>
                  ) : (
                    <ul className="findings-list">
                      {result.findings.map((finding, index) => (
                        <li key={`${index}-${finding}`}>
                          <AlertTriangle size={14} />
                          <span>{finding}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="kv-grid">
                  <div className="meta-item">
                    <span>Program ID</span>
                    <strong>{result.attestation.programId}</strong>
                  </div>
                  <div className="meta-item">
                    <span>Milestone ID</span>
                    <strong>{result.attestation.milestoneId}</strong>
                  </div>
                  <div className="meta-item">
                    <span>Nonce</span>
                    <strong>{result.attestation.nonce}</strong>
                  </div>
                  <div className="meta-item">
                    <span>Deadline</span>
                    <strong>{formatTimestamp(result.attestation.deadline)}</strong>
                  </div>
                </div>

                <HashLine label="Report Hash (bytes32)" value={result.reportHash} />
                <HashLine label="EIP-712 Digest" value={result.digest} />
                <HashLine
                  label="Signature (65-byte hex)"
                  value={result.signature}
                  emptyText="Unsigned — no signature from backend"
                />
                <HashLine label="Signer" value={result.signer} />

                <div className="submit-box">
                  <button
                    type="button"
                    className="btn btn-primary btn-block"
                    onClick={() => void handleSubmitMilestone()}
                    disabled={submitting || submitDisabledReason !== null}
                    title={submitDisabledReason ?? "Submit attestation on-chain."}
                  >
                    {submitting ? <Spinner size={14} /> : null}
                    {submitting ? "Submitting milestone..." : "Submit Milestone"}
                  </button>
                  {submitDisabledReason ? (
                    <p className="action-help action-hint" title={submitDisabledReason}>
                      {shortStatusReason(submitDisabledReason)}
                    </p>
                  ) : null}
                  {submitError ? <Notice tone="rose">{submitError}</Notice> : null}
                  {submitSuccess ? (
                    <>
                      <Notice tone="emerald">
                        <CheckCircle2 size={15} />
                        <span>{submitSuccess}</span>
                      </Notice>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onNavigate("escrow")}
                      >
                        View in Escrow <ArrowRight size={14} />
                      </button>
                    </>
                  ) : null}
                </div>
              </>
            )}
          </SubCard>
        </div>
      </div>
    </Panel>
  );
}
