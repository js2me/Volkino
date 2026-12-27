import { createSignal, onCleanup, Show } from 'solid-js';
import { runInAction } from 'mobx';
import type { Globals } from '../../../globals';
import {
  providerNames,
  type Libraries,
  type Library,
} from '../../services/online';
import { Field } from '../field';
import './style.css';

export function LibraryForm(props: { globals: Globals; provider: Library }) {
  const provider = props.provider;
  const name = providerNames[provider];
  const account = () => props.globals.config.libraries?.[provider];
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal('');
  let root!: HTMLElement;
  let address!: HTMLInputElement;
  let username!: HTMLInputElement;
  let password!: HTMLInputElement;
  onCleanup(() => {
    if (password) password.value = '';
  });
  function submit() {
    if (busy()) return;
    const disconnect = !!account();
    if (!disconnect && (!address.value.trim() || !username.value.trim())) {
      setError('Укажите адрес сервера и имя пользователя.');
      (!address.value.trim() ? address : username).focus();
      return;
    }
    const data = disconnect
      ? { provider }
      : {
          provider,
          address: address.value.trim(),
          username: username.value.trim(),
          password: password.value,
        };
    if (password) password.value = '';
    setError('');
    setBusy(true);
    props.globals.api<{ libraries: Libraries; warning?: string }>(
      'libraries/' + (disconnect ? 'disconnect' : 'connect'),
      data,
      (problem, result) => {
        if (props.globals.unmountSignal.aborted) return;
        if (problem) {
          setBusy(false);
          setError(problem.message);
          if (root.isConnected)
            root
              .querySelector<HTMLElement>('input[type="password"], button')
              ?.focus();
          else props.globals.toast(problem.message);
          return;
        }
        runInAction(() => {
          props.globals.config = {
            ...props.globals.config,
            libraries: result.libraries,
          };
        });
        setBusy(false);
        props.globals.toast(
          result.warning || name + (disconnect ? ' отключён' : ' подключён'),
        );
        queueMicrotask(() => {
          if (root.isConnected)
            root.querySelector<HTMLElement>('input,button')?.focus();
          else document.getElementById('online-tab-' + provider)?.focus();
        });
      },
    );
  }
  return (
    <section class="library-form" ref={root} aria-label={'Медиатека ' + name}>
      <Show
        when={account()}
        fallback={
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
            autocomplete="off"
          >
            <Field id="library-address" label={'Адрес сервера ' + name}>
              <input
                ref={address}
                class="input"
                type="url"
                id="library-address"
                maxLength={512}
                placeholder="http://192.168.1.5:8096"
                disabled={busy()}
              />
            </Field>
            <div class="two-columns">
              <Field id="library-user" label="Имя пользователя">
                <input
                  ref={username}
                  class="input"
                  id="library-user"
                  maxLength={128}
                  disabled={busy()}
                />
              </Field>
              <Field id="library-password" label="Пароль">
                <input
                  ref={password}
                  class="input"
                  type="password"
                  id="library-password"
                  autocomplete="off"
                  maxLength={1024}
                  disabled={busy()}
                />
              </Field>
            </div>
            <p class="muted">
              Пароль нужен только для входа. Используйте HTTPS. По HTTP данные
              передаются открыто, подключайтесь так только в доверенной домашней
              сети.
            </p>
            <button class="btn primary" type="submit" disabled={busy()}>
              {busy() ? 'Подключаем…' : 'Подключить ' + name}
            </button>
          </form>
        }
      >
        {(library) => (
          <>
            <p>
              {library().username} · {library().address}
            </p>
            <button class="btn" disabled={busy()} onClick={submit}>
              {busy() ? 'Отключаем…' : 'Отключить ' + name}
            </button>
          </>
        )}
      </Show>
      <Show when={error()}>
        <p class="error-text" role="alert">
          {error()}
        </p>
      </Show>
    </section>
  );
}

export function LibrarySettings(props: { globals: Globals }) {
  const [provider, choose] = createSignal<Library>('jellyfin');
  return (
    <section class="library-settings">
      <h2>Домашние медиатеки</h2>
      <p class="muted">
        Подключите свои серверы и откройте «Ещё источники» в поиске или карточке
        фильма.
      </p>
      <Field id="library-provider" label="Сервис">
        <select
          id="library-provider"
          class="input"
          value={provider()}
          onChange={(event) => choose(event.currentTarget.value as Library)}
        >
          <option value="jellyfin">
            Jellyfin
            {props.globals.config.libraries?.jellyfin ? ' · подключён' : ''}
          </option>
          <option value="emby">
            Emby{props.globals.config.libraries?.emby ? ' · подключён' : ''}
          </option>
        </select>
      </Field>
      <Show keyed when={provider()}>
        {(p) => <LibraryForm globals={props.globals} provider={p} />}
      </Show>
    </section>
  );
}
