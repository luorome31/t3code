import {
  AuthOrchestrationOperateScope,
  BotGroupId,
  BotId,
  EnvironmentId,
  ProjectId,
  type AuthSessionState,
  type ServerConfig,
  WS_METHODS,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import {
  AVAILABLE_CONNECTION_STATE,
  BearerConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as Persistence from "../platform/persistence.ts";
import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import type { RpcSession } from "../rpc/session.ts";
import * as EnvironmentServers from "./environmentServers.ts";
import { createServerEnvironmentAtoms } from "./server.ts";

vi.mock("./session.ts", () => ({
  createEnvironmentSessionAtoms: () => ({ sessionStateAtom: sessions }),
}));
const grant: AuthSessionState = {
  authenticated: true,
  auth: {
    policy: "remote-reachable",
    bootstrapMethods: [],
    sessionMethods: [],
    sessionCookieName: "test",
  },
  scopes: [AuthOrchestrationOperateScope],
  permissions: [AuthOrchestrationOperateScope],
};
const sessions = Atom.family((_id: EnvironmentId) => Atom.make(AsyncResult.success(grant)));

const ENVIRONMENT_ID = EnvironmentId.make("environment-1");
const botId = BotId.make("bot-a");
const groupId = BotGroupId.make("group-a");
const projectId = ProjectId.make("project-a");
const CONFIG = {} as ServerConfig;

const session = (client: WsRpcProtocolClient): RpcSession => ({
  client,
  initialConfig: Effect.succeed(CONFIG),
  subscribeServerConfig: () => Stream.empty,
  ready: Effect.void,
  probe: Effect.void,
  awaitingReply: Effect.succeed(false),
  inboundFrames: Effect.succeed(0),
  closed: Effect.never,
});

const botList = (updatedAt: string) => ({
  bots: [{ id: botId, updatedAt, homeThreadId: null }],
  threads: [],
});
const groupList = (updatedAt: string, memberBotIds: ReadonlyArray<BotId>) => ({
  groups: [
    {
      id: groupId,
      name: "Crew",
      homeProjectId: projectId,
      memberBotIds,
      settings: { mentionOnly: true, quietByDefault: true },
      createdAt: "t0",
      updatedAt,
    },
  ],
});

describe("bot phase 3 RPC refresh triggers", () => {
  it.effect("refetches look-around and group queries when their live data changes", () =>
    Effect.gen(function* () {
      const botGate = yield* Deferred.make<void>();
      const groupGate = yield* Deferred.make<void>();
      const lookAroundRefetched = yield* Deferred.make<void>();
      const groupRefetched = yield* Deferred.make<void>();
      let lookAroundReads = 0;
      let groupReads = 0;
      const client = {
        [WS_METHODS.botsSubscribe]: () =>
          Stream.concat(
            Stream.make(botList("t1")),
            Stream.fromEffect(Deferred.await(botGate).pipe(Effect.as(botList("t2")))),
          ),
        [WS_METHODS.botsItemsSubscribe]: () => Stream.never,
        [WS_METHODS.botsRunsSubscribe]: () => Stream.never,
        [WS_METHODS.botsGroupsSubscribe]: () =>
          Stream.concat(
            Stream.make(groupList("g1", [botId])),
            Stream.fromEffect(Deferred.await(groupGate).pipe(Effect.as(groupList("g1", [])))),
          ),
        [WS_METHODS.botsLookAroundGet]: () =>
          Effect.sync(() => {
            lookAroundReads += 1;
            if (lookAroundReads === 2) {
              Deferred.doneUnsafe(lookAroundRefetched, Exit.void);
            }
            return { marker: lookAroundReads };
          }),
        [WS_METHODS.botsGroupGet]: () =>
          Effect.sync(() => {
            groupReads += 1;
            if (groupReads === 2) {
              Deferred.doneUnsafe(groupRefetched, Exit.void);
            }
            return { marker: groupReads };
          }),
      } as unknown as WsRpcProtocolClient;
      const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
        target: new BearerConnectionTarget({
          environmentId: ENVIRONMENT_ID,
          label: "Test environment",
          connectionId: "test",
        }),
        state: yield* SubscriptionRef.make<SupervisorConnectionState>({
          ...AVAILABLE_CONNECTION_STATE,
          phase: "connected",
        }),
        session: yield* SubscriptionRef.make(Option.some(session(client))),
        prepared: yield* SubscriptionRef.make(Option.none<PreparedConnection>()),
        connect: Effect.void,
        disconnect: Effect.void,
        retryNow: Effect.void,
      } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
      const runtime = Atom.runtime(
        Layer.mergeAll(
          Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, {
            run: (_environmentId: EnvironmentId, effect: Effect.Effect<unknown, never, never>) =>
              Effect.provideService(
                effect,
                EnvironmentSupervisor.EnvironmentSupervisor,
                supervisor,
              ),
            followStream: (
              _environmentId: EnvironmentId,
              stream: Stream.Stream<unknown, never, never>,
            ) =>
              Stream.provideService(
                stream,
                EnvironmentSupervisor.EnvironmentSupervisor,
                supervisor,
              ),
          } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]),
          Layer.succeed(Persistence.EnvironmentCacheStore, {
            loadServerConfig: () => Effect.succeedNone,
          } as unknown as Persistence.EnvironmentCacheStore["Service"]),
          Layer.succeed(EnvironmentServers.EnvironmentServers, {
            subscription: {},
            projection: () => Stream.empty,
            config: () => Stream.empty,
            lifecycle: () => Stream.empty,
            workspaceSnapshots: () => Stream.empty,
            skillMentions: () => Stream.empty,
            registrationToken: () => Effect.succeed(0),
            recordProviderRefresh: () => Effect.void,
          } as unknown as EnvironmentServers.EnvironmentServers["Service"]),
        ),
      );
      const atoms = createServerEnvironmentAtoms(runtime, {
        initialConfigValueAtom: () => Atom.make(CONFIG),
      });
      const registry = yield* Effect.acquireRelease(Effect.sync(AtomRegistry.make), (value) =>
        Effect.sync(() => value.dispose()),
      );
      const settle = <A, E>(atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>) =>
        AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }).pipe(
          Effect.tap(() => Effect.yieldNow),
        );
      const firstSuccess = Effect.fn("Test.firstSuccess")(function* <A, E>(
        atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
      ) {
        const deferred = yield* Deferred.make<void>();
        const unsubscribe = registry.subscribe(
          atom,
          (result) => {
            if (AsyncResult.isSuccess(result)) Deferred.doneUnsafe(deferred, Exit.void);
          },
          { immediate: true },
        );
        yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));
        yield* Deferred.await(deferred);
      });

      const live = atoms.botsLive({ environmentId: ENVIRONMENT_ID, input: {} });
      const unmountLive = registry.mount(live);
      yield* firstSuccess(live);
      const lookAround = atoms.botsLookAroundGet({
        environmentId: ENVIRONMENT_ID,
        input: { botId },
      });
      const unmountLookAround = registry.mount(lookAround);
      yield* settle(lookAround);
      expect(lookAroundReads).toBe(1);
      yield* Deferred.succeed(botGate, undefined);
      yield* Deferred.await(lookAroundRefetched);
      expect(lookAroundReads).toBe(2);
      unmountLookAround();

      const groups = atoms.botsGroupsSubscribe({ environmentId: ENVIRONMENT_ID, input: {} });
      const unmountGroups = registry.mount(groups);
      yield* firstSuccess(groups);
      const group = atoms.botsGroupGet({ environmentId: ENVIRONMENT_ID, input: { groupId } });
      const unmountGroup = registry.mount(group);
      yield* settle(group);
      expect(groupReads).toBe(1);
      yield* Deferred.succeed(groupGate, undefined);
      yield* Deferred.await(groupRefetched);
      expect(groupReads).toBe(2);
      unmountGroup();
      unmountGroups();
      unmountLive();
    }),
  );
});
