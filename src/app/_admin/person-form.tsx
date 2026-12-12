"use client";

import { useActionState, useState } from "react";
import type { FormState } from "./actions";

type Values = Record<string, string>;

type Props = {
  mode: "add" | "edit";
  action: (prev: FormState, form: FormData) => Promise<FormState>;
  adminKey: string;
  cifId?: string;
  initial: Values;
  accountTypes: readonly string[];
  creditTypes: readonly string[];
  cardStatuses: readonly string[];
};

const input = "mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none";

function Field({ label, name, v, type = "text", hint, readOnly, ...rest }: {
  label: string; name: string; v: Values; type?: string; hint?: string; readOnly?: boolean;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block text-sm">
      <span className="font-medium text-neutral-800">{label}</span>
      <input name={name} type={type} defaultValue={v[name] ?? ""} readOnly={readOnly}
        className={`${input} ${readOnly ? "bg-neutral-100 text-neutral-500" : ""}`} {...rest} />
      {hint && <span className="mt-1 block text-xs text-neutral-500">{hint}</span>}
    </label>
  );
}

function Select({ label, name, v, options }: { label: string; name: string; v: Values; options: readonly string[] }) {
  return (
    <label className="block text-sm">
      <span className="font-medium text-neutral-800">{label}</span>
      <select name={name} defaultValue={v[name] ?? options[0]} className={input}>
        {options.map((o) => <option key={o} value={o}>{o.replace("_", " ")}</option>)}
      </select>
    </label>
  );
}

function Toggle({ name, v, label }: { name: string; v: Values; label: string }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={v[name] === "on"} className="h-4 w-4" />
      {label}
    </label>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="rounded-lg border border-neutral-200 p-4">
      <legend className="px-1 text-sm font-semibold">{title}</legend>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

function Optional({ name, title, v, children }: { name: string; title: string; v: Values; children: React.ReactNode }) {
  const [open, setOpen] = useState(v[name] === "on");
  return (
    <fieldset className="rounded-lg border border-neutral-200 p-4">
      <legend className="px-1">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" name={name} checked={open} onChange={(e) => setOpen(e.target.checked)} className="h-4 w-4" />
          {title}
        </label>
      </legend>
      {open && <div className="grid gap-4 sm:grid-cols-2">{children}</div>}
    </fieldset>
  );
}

export function PersonForm({ mode, action, adminKey, cifId, initial, accountTypes, creditTypes, cardStatuses }: Props) {
  const [state, formAction, pending] = useActionState(action, { version: 0 });
  // After an error, keep what was typed. After a successful add, start empty again.
  const v = state.values ?? initial;

  return (
    <form key={state.version} action={formAction} className="space-y-5">
      <input type="hidden" name="key" value={adminKey} />
      {cifId && <input type="hidden" name="cifId" value={cifId} />}

      {state.errors && (
        <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          <ul className="list-disc pl-5">{state.errors.map((e) => <li key={e}>{e}</li>)}</ul>
        </div>
      )}
      {state.message && (
        <div role="status" className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-800">{state.message}</div>
      )}

      <Section title="Person">
        <Field label="Full name" name="name" v={v} required />
        <Field label="Mobile (the number they call from)" name="mobile" v={v} inputMode="tel" placeholder="98XXXXXXXX" required />
      </Section>

      <Section title="Savings account">
        <Select label="Account type" name="accountType" v={v} options={accountTypes} />
        <Field label="Balance (₹)" name="balance" v={v} type="number" step="0.01" min="0" required />
        <Field label="Account number, last 4" name="accountLast4" v={v} inputMode="numeric" maxLength={4} pattern="\d{4}"
          required={mode === "add"} readOnly={mode === "edit"}
          hint={mode === "edit" ? "Can't be changed. Delete and add the person again to change it." : "Caller can verify with this."} />
      </Section>

      <Section title="Debit card">
        <Field label="Card number, last 4" name="debitLast4" v={v} inputMode="numeric" maxLength={4} pattern="\d{4}" required hint="Caller can verify with this." />
        <Select label="Status" name="debitStatus" v={v} options={cardStatuses} />
        <div className="flex flex-wrap gap-4 sm:col-span-2">
          <Toggle name="ecom" v={v} label="Online payments on" />
          <Toggle name="pos" v={v} label="Shop (POS) on" />
          <Toggle name="atm" v={v} label="ATM on" />
        </div>
      </Section>

      <Optional name="hasCredit" title="Credit card" v={v}>
        <Field label="Card number, last 4" name="creditLast4" v={v} inputMode="numeric" maxLength={4} pattern="\d{4}" />
        <Select label="Card type" name="creditType" v={v} options={creditTypes} />
        <Field label="Credit limit (₹)" name="creditLimit" v={v} type="number" step="0.01" min="0" />
        <Field label="Outstanding (₹)" name="creditOutstanding" v={v} type="number" step="0.01" min="0" />
        <Field label="Bill date" name="creditBillDate" v={v} type="date" />
        <Field label="Due date" name="creditDueDate" v={v} type="date" />
        <Select label="Status" name="creditStatus" v={v} options={cardStatuses} />
      </Optional>

      <Optional name="hasLoan" title="Loan" v={v}>
        <Field label="Outstanding (₹)" name="loanBalance" v={v} type="number" step="0.01" min="0" />
        <Field label="EMI (₹)" name="emiAmount" v={v} type="number" step="0.01" min="0" />
        <Field label="EMIs paid" name="emisPaid" v={v} type="number" min="0" />
        <Field label="EMIs left" name="emisLeft" v={v} type="number" min="0" />
        <Field label="Next EMI date" name="emiDueDate" v={v} type="date" />
      </Optional>

      <Optional name="hasFd" title="Fixed deposit" v={v}>
        <Field label="Amount (₹)" name="fdBalance" v={v} type="number" step="0.01" min="0" />
        <Field label="Interest rate (%)" name="fdRate" v={v} type="number" step="0.01" min="0" />
        <Field label="Maturity date" name="fdMaturity" v={v} type="date" />
      </Optional>

      <button type="submit" disabled={pending}
        className="rounded-md bg-neutral-900 px-5 py-2 text-sm font-medium text-white disabled:opacity-50">
        {pending ? "Saving…" : mode === "add" ? "Add person" : "Save changes"}
      </button>
    </form>
  );
}
