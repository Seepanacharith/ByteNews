import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import {
  generateRegistrationOptions,
  generateAuthenticationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
  RegistrationResponseJSON,
  AuthenticationResponseJSON,
} from '@simplewebauthn/server';
import type { Cache } from './lite';
import { Db } from 'mongodb';
import { Request, Response } from 'express';
import { hash, mergeFeedback, Reader, readers, issueSession } from './storage';

const origin = new URL(process.env.PUBLIC_URL || 'http://localhost:3000');
const rpID = origin.hostname;
const challengeKey = (id: string) => 'passkey:challenge:' + id;
type Credential = { _id: string; owner: string; publicKey: string; counter: number };

export async function options(cache: Cache, reader: Reader, mode: string) {
  if (reader.identity || !['register', 'login'].includes(mode))
    throw new BadRequestException('Sign out before switching profiles.');
  const request =
    mode === 'register'
      ? await generateRegistrationOptions({
          rpName: 'ByteNews',
          rpID,
          userName: 'Reader ' + reader._id.slice(0, 8),
          userID: Buffer.from(reader._id, 'hex'),
          authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
          attestationType: 'none',
        })
      : await generateAuthenticationOptions({ rpID, userVerification: 'required' });
  await cache.set(
    challengeKey(reader._id),
    JSON.stringify({ mode, challenge: request.challenge }),
    'EX',
    180,
  );
  return request;
}

export async function finish(
  db: Db,
  cache: Cache,
  reader: Reader,
  req: Request,
  res: Response,
  response: RegistrationResponseJSON | AuthenticationResponseJSON,
) {
  const entry = await cache.getdel(challengeKey(reader._id));
  if (!entry || reader.identity || typeof response?.id !== 'string')
    throw new BadRequestException('Request a new passkey challenge.');
  const { mode, challenge } = JSON.parse(entry);
  const check = {
    expectedOrigin: origin.origin,
    expectedRPID: rpID,
    expectedChallenge: challenge,
    requireUserVerification: true,
  };
  const keys = db.collection<Credential>('passkeys');
  let owner: string;
  if (mode === 'register') {
    const result = await verifyRegistrationResponse({
      ...check,
      response: response as RegistrationResponseJSON,
    }).catch(() => null);
    if (!result?.verified || !result.registrationInfo)
      throw new UnauthorizedException('Unable to verify the passkey.');
    const { credential } = result.registrationInfo;
    owner = hash('passkey:' + credential.id);
    await keys.insertOne({
      _id: credential.id,
      owner,
      publicKey: Buffer.from(credential.publicKey).toString('base64'),
      counter: credential.counter,
    });
  } else {
    const key = await keys.findOne({ _id: response.id });
    if (!key) throw new UnauthorizedException('This passkey is not registered.');
    const credential = {
      id: key._id,
      counter: key.counter,
      publicKey: new Uint8Array(Buffer.from(key.publicKey, 'base64')),
    };
    const result = await verifyAuthenticationResponse({
      ...check,
      credential,
      response: response as AuthenticationResponseJSON,
    }).catch(() => null);
    if (!result?.verified) throw new UnauthorizedException('Unable to verify the passkey.');
    const update = await keys.updateOne(
      { _id: key._id, counter: key.counter },
      { $set: { counter: result.authenticationInfo.newCounter } },
    );
    if (!update.matchedCount) throw new UnauthorizedException('Start a new sign-in.');
    owner = key.owner;
  }
  await readers(db).updateOne(
    { _id: owner },
    {
      $setOnInsert: {
        identity: owner,
        name: 'Reader ' + reader._id.slice(0, 8),
        created: new Date(),
        alerts: reader.alerts,
      },
      $addToSet: {
        saved: { $each: reader.saved },
        interests: { $each: reader.interests },
        follows: { $each: reader.follows },
        history: { $each: reader.history },
      },
    },
    { upsert: true },
  );
  await mergeFeedback(db, reader, owner);
  const cookie = req.headers.cookie?.match(/(?:^|;\s*)ns_reader=([\w-]{43})/)?.[1];
  if (cookie) await db.collection<any>('sessions').deleteOne({ _id: hash(cookie) });
  await issueSession(db, res, owner);
  return { ok: true };
}
