import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Reader } from './Reader';
import { unpack, type Envelope } from './envelope';
import type { Edition } from './model';

function Unlock({ payload }: { payload: Envelope }) {
  const [book, setBook] = useState<Edition>();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (book) return <Reader edition={book} />;
  return (
    <div className="sv grove">
      <form
        className="unlock"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            setBook(await unpack(payload, password));
            setPassword('');
          } catch (e) {
            setError(String(e).replace(/^Error: /, ''));
          } finally {
            setBusy(false);
          }
        }}
      >
        <i className="bird" />
        <h1>Родовая летопись</h1>
        <label htmlFor="pass">Пароль для чтения</label>
        <input
          id="pass"
          type="password"
          autoFocus
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? 'Открываем…' : 'Открыть летопись'}
        </button>
      </form>
    </div>
  );
}
async function main() {
  const root = createRoot(document.getElementById('root')!);
  try {
    const element = document.getElementById('data')!;
    const payload = JSON.parse(element.textContent!) as Envelope;
    element.remove();
    root.render(
      payload.encrypted ? <Unlock payload={payload} /> : <Reader edition={await unpack(payload)} />,
    );
  } catch {
    root.render(<p>Не удалось открыть летопись. Попросите автора повторно сохранить сайт.</p>);
  }
}
void main();
