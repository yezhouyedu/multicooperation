export function loginScope() {
  return typeof window === 'undefined'
    ? ''
    : `${sessionStorage.exp_admission_id}:${sessionStorage.exp_login_version}`;
}

export async function participantFetch(url: string, init: RequestInit = {}) {
  const token = sessionStorage.getItem('exp_login_token');
  const participant = sessionStorage.getItem('exp_participant_id');
  const headers = new Headers(init.headers);
  if (token && participant) {
    headers.set('X-Experiment-Token', token);
    headers.set('X-Experiment-Participant', participant);
  }
  const response = await fetch(url, { ...init, headers });
  if (response.status === 401 && sessionStorage.getItem('exp_login_token') === token)
    window.dispatchEvent(new Event('experiment-login-expired'));
  return response;
}
