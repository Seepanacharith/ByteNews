import http from 'k6/http';
import { check, sleep } from 'k6';
export const options = {
  vus: Number(__ENV.VUS || 8),
  duration: __ENV.DURATION || '30s',
  thresholds: {http_req_failed: ['rate<0.01'], http_req_duration: ['p(95)<1000']},
};
const origin = __ENV.BASE_URL || 'http://localhost:3000';
export default function () {
  if (__ITER === 0) http.get(origin + '/api/me');
  const response = http.get(origin + '/api/feed');
  check(response, {'feed is available': r => r.status === 200 && Array.isArray(r.json('stories'))});
  sleep(0.25);
}
