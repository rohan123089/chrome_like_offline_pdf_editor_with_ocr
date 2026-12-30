// node_modules/@cloudflare/workers-oauth-provider/dist/oauth-provider.js
import { WorkerEntrypoint } from "cloudflare:workers";
var __typeError = (msg) => {
  throw TypeError(msg);
};
var __accessCheck = (obj, member, msg) => member.has(obj) || __typeError("Cannot " + msg);
var __privateGet = (obj, member, getter) => (__accessCheck(obj, member, "read from private field"), getter ? getter.call(obj) : member.get(obj));
var __privateAdd = (obj, member, value) => member.has(obj) ? __typeError("Cannot add the same private member more than once") : member instanceof WeakSet ? member.add(obj) : member.set(obj, value);
var __privateSet = (obj, member, value, setter) => (__accessCheck(obj, member, "write to private field"), setter ? setter.call(obj, value) : member.set(obj, value), value);
var _impl;
var OAuthProvider = class {
  /**
   * Creates a new OAuth provider instance
   * @param options - Configuration options for the provider
   */
  constructor(options) {
    __privateAdd(this, _impl);
    __privateSet(this, _impl, new OAuthProviderImpl(options));
  }
  /**
   * Main fetch handler for the Worker
   * Routes requests to the appropriate handler based on the URL
   * @param request - The HTTP request
   * @param env - Cloudflare Worker environment variables
   * @param ctx - Cloudflare Worker execution context
   * @returns A Promise resolving to an HTTP Response
   */
  fetch(request, env, ctx) {
    return __privateGet(this, _impl).fetch(request, env, ctx);
  }
};
_impl = /* @__PURE__ */ new WeakMap();
var OAuthProviderImpl = class {
  /**
   * Creates a new OAuth provider instance
   * @param options - Configuration options for the provider
   */
  constructor(options) {
    this.typedApiHandlers = [];
    const hasSingleHandlerConfig = !!(options.apiRoute && options.apiHandler);
    const hasMultiHandlerConfig = !!options.apiHandlers;
    if (hasSingleHandlerConfig && hasMultiHandlerConfig) {
      throw new TypeError(
        "Cannot use both apiRoute/apiHandler and apiHandlers. Use either apiRoute + apiHandler OR apiHandlers, not both."
      );
    }
    if (!hasSingleHandlerConfig && !hasMultiHandlerConfig) {
      throw new TypeError(
        "Must provide either apiRoute + apiHandler OR apiHandlers. No API route configuration provided."
      );
    }
    this.typedDefaultHandler = this.validateHandler(options.defaultHandler, "defaultHandler");
    if (hasSingleHandlerConfig) {
      const apiHandler2 = this.validateHandler(options.apiHandler, "apiHandler");
      if (Array.isArray(options.apiRoute)) {
        options.apiRoute.forEach((route, index) => {
          this.validateEndpoint(route, `apiRoute[${index}]`);
          this.typedApiHandlers.push([route, apiHandler2]);
        });
      } else {
        this.validateEndpoint(options.apiRoute, "apiRoute");
        this.typedApiHandlers.push([options.apiRoute, apiHandler2]);
      }
    } else {
      for (const [route, handler] of Object.entries(options.apiHandlers)) {
        this.validateEndpoint(route, `apiHandlers key: ${route}`);
        this.typedApiHandlers.push([route, this.validateHandler(handler, `apiHandlers[${route}]`)]);
      }
    }
    this.validateEndpoint(options.authorizeEndpoint, "authorizeEndpoint");
    this.validateEndpoint(options.tokenEndpoint, "tokenEndpoint");
    if (options.clientRegistrationEndpoint) {
      this.validateEndpoint(options.clientRegistrationEndpoint, "clientRegistrationEndpoint");
    }
    this.options = {
      accessTokenTTL: DEFAULT_ACCESS_TOKEN_TTL,
      onError: ({ status, code, description }) => console.warn(`OAuth error response: ${status} ${code} - ${description}`),
      ...options
    };
  }
  /**
   * Validates that an endpoint is either an absolute path or a full URL
   * @param endpoint - The endpoint to validate
   * @param name - The name of the endpoint property for error messages
   * @throws TypeError if the endpoint is invalid
   */
  validateEndpoint(endpoint, name) {
    if (this.isPath(endpoint)) {
      if (!endpoint.startsWith("/")) {
        throw new TypeError(`${name} path must be an absolute path starting with /`);
      }
    } else {
      try {
        new URL(endpoint);
      } catch (e) {
        throw new TypeError(`${name} must be either an absolute path starting with / or a valid URL`);
      }
    }
  }
  /**
   * Validates that a handler is either an ExportedHandler or a class extending WorkerEntrypoint
   * @param handler - The handler to validate
   * @param name - The name of the handler property for error messages
   * @returns The type of the handler (EXPORTED_HANDLER or WORKER_ENTRYPOINT)
   * @throws TypeError if the handler is invalid
   */
  validateHandler(handler, name) {
    if (typeof handler === "object" && handler !== null && typeof handler.fetch === "function") {
      return { type: 0, handler };
    }
    if (typeof handler === "function" && handler.prototype instanceof WorkerEntrypoint) {
      return { type: 1, handler };
    }
    throw new TypeError(
      `${name} must be either an ExportedHandler object with a fetch method or a class extending WorkerEntrypoint`
    );
  }
  /**
   * Main fetch handler for the Worker
   * Routes requests to the appropriate handler based on the URL
   * @param request - The HTTP request
   * @param env - Cloudflare Worker environment variables
   * @param ctx - Cloudflare Worker execution context
   * @returns A Promise resolving to an HTTP Response
   */
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      if (this.isApiRequest(url) || url.pathname === "/.well-known/oauth-authorization-server" || this.isTokenEndpoint(url) || this.options.clientRegistrationEndpoint && this.isClientRegistrationEndpoint(url)) {
        return this.addCorsHeaders(
          new Response(null, {
            status: 204,
            headers: { "Content-Length": "0" }
          }),
          request
        );
      }
    }
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      const response = await this.handleMetadataDiscovery(url);
      return this.addCorsHeaders(response, request);
    }
    if (this.isTokenEndpoint(url)) {
      const response = await this.handleTokenRequest(request, env);
      return this.addCorsHeaders(response, request);
    }
    if (this.options.clientRegistrationEndpoint && this.isClientRegistrationEndpoint(url)) {
      const response = await this.handleClientRegistration(request, env);
      return this.addCorsHeaders(response, request);
    }
    if (this.isApiRequest(url)) {
      const response = await this.handleApiRequest(request, env, ctx);
      return this.addCorsHeaders(response, request);
    }
    if (!env.OAUTH_PROVIDER) {
      env.OAUTH_PROVIDER = this.createOAuthHelpers(env);
    }
    if (this.typedDefaultHandler.type === 0) {
      return this.typedDefaultHandler.handler.fetch(
        request,
        env,
        ctx
      );
    } else {
      const handler = new this.typedDefaultHandler.handler(ctx, env);
      return handler.fetch(request);
    }
  }
  /**
   * Determines if an endpoint configuration is a path or a full URL
   * @param endpoint - The endpoint configuration
   * @returns True if the endpoint is a path (starts with /), false if it's a full URL
   */
  isPath(endpoint) {
    return endpoint.startsWith("/");
  }
  /**
   * Matches a URL against an endpoint pattern that can be a full URL or just a path
   * @param url - The URL to check
   * @param endpoint - The endpoint pattern (full URL or path)
   * @returns True if the URL matches the endpoint pattern
   */
  matchEndpoint(url, endpoint) {
    if (this.isPath(endpoint)) {
      return url.pathname === endpoint;
    } else {
      const endpointUrl = new URL(endpoint);
      return url.hostname === endpointUrl.hostname && url.pathname === endpointUrl.pathname;
    }
  }
  /**
   * Checks if a URL matches the configured token endpoint
   * @param url - The URL to check
   * @returns True if the URL matches the token endpoint
   */
  isTokenEndpoint(url) {
    return this.matchEndpoint(url, this.options.tokenEndpoint);
  }
  /**
   * Checks if a URL matches the configured client registration endpoint
   * @param url - The URL to check
   * @returns True if the URL matches the client registration endpoint
   */
  isClientRegistrationEndpoint(url) {
    if (!this.options.clientRegistrationEndpoint) return false;
    return this.matchEndpoint(url, this.options.clientRegistrationEndpoint);
  }
  /**
   * Checks if a URL matches a specific API route
   * @param url - The URL to check
   * @param route - The API route to check against
   * @returns True if the URL matches the API route
   */
  matchApiRoute(url, route) {
    if (this.isPath(route)) {
      return url.pathname.startsWith(route);
    } else {
      const apiUrl = new URL(route);
      return url.hostname === apiUrl.hostname && url.pathname.startsWith(apiUrl.pathname);
    }
  }
  /**
   * Checks if a URL is an API request based on the configured API route(s)
   * @param url - The URL to check
   * @returns True if the URL matches any of the API routes
   */
  isApiRequest(url) {
    for (const [route, _] of this.typedApiHandlers) {
      if (this.matchApiRoute(url, route)) {
        return true;
      }
    }
    return false;
  }
  /**
   * Finds the appropriate API handler for a URL
   * @param url - The URL to find a handler for
   * @returns The TypedHandler for the URL, or undefined if no handler matches
   */
  findApiHandlerForUrl(url) {
    for (const [route, handler] of this.typedApiHandlers) {
      if (this.matchApiRoute(url, route)) {
        return handler;
      }
    }
    return void 0;
  }
  /**
   * Gets the full URL for an endpoint, using the provided request URL's
   * origin for endpoints specified as just paths
   * @param endpoint - The endpoint configuration (path or full URL)
   * @param requestUrl - The URL of the incoming request
   * @returns The full URL for the endpoint
   */
  getFullEndpointUrl(endpoint, requestUrl) {
    if (this.isPath(endpoint)) {
      return `${requestUrl.origin}${endpoint}`;
    } else {
      return endpoint;
    }
  }
  /**
   * Adds CORS headers to a response
   * @param response - The response to add CORS headers to
   * @param request - The original request
   * @returns A new Response with CORS headers added
   */
  addCorsHeaders(response, request) {
    const origin = request.headers.get("Origin");
    if (!origin) {
      return response;
    }
    const newResponse = new Response(response.body, response);
    newResponse.headers.set("Access-Control-Allow-Origin", origin);
    newResponse.headers.set("Access-Control-Allow-Methods", "*");
    newResponse.headers.set("Access-Control-Allow-Headers", "Authorization, *");
    newResponse.headers.set("Access-Control-Max-Age", "86400");
    return newResponse;
  }
  /**
   * Handles the OAuth metadata discovery endpoint
   * Implements RFC 8414 for OAuth Server Metadata
   * @param requestUrl - The URL of the incoming request
   * @returns Response with OAuth server metadata
   */
  async handleMetadataDiscovery(requestUrl) {
    const tokenEndpoint = this.getFullEndpointUrl(this.options.tokenEndpoint, requestUrl);
    const authorizeEndpoint = this.getFullEndpointUrl(this.options.authorizeEndpoint, requestUrl);
    let registrationEndpoint = void 0;
    if (this.options.clientRegistrationEndpoint) {
      registrationEndpoint = this.getFullEndpointUrl(this.options.clientRegistrationEndpoint, requestUrl);
    }
    const responseTypesSupported = ["code"];
    if (this.options.allowImplicitFlow) {
      responseTypesSupported.push("token");
    }
    const metadata = {
      issuer: new URL(tokenEndpoint).origin,
      authorization_endpoint: authorizeEndpoint,
      token_endpoint: tokenEndpoint,
      // not implemented: jwks_uri
      registration_endpoint: registrationEndpoint,
      scopes_supported: this.options.scopesSupported,
      response_types_supported: responseTypesSupported,
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      // Support "none" auth method for public clients
      token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post", "none"],
      // not implemented: token_endpoint_auth_signing_alg_values_supported
      // not implemented: service_documentation
      // not implemented: ui_locales_supported
      // not implemented: op_policy_uri
      // not implemented: op_tos_uri
      revocation_endpoint: tokenEndpoint,
      // Reusing token endpoint for revocation
      // not implemented: revocation_endpoint_auth_methods_supported
      // not implemented: revocation_endpoint_auth_signing_alg_values_supported
      // not implemented: introspection_endpoint
      // not implemented: introspection_endpoint_auth_methods_supported
      // not implemented: introspection_endpoint_auth_signing_alg_values_supported
      code_challenge_methods_supported: ["plain", "S256"]
      // PKCE support
    };
    return new Response(JSON.stringify(metadata), {
      headers: { "Content-Type": "application/json" }
    });
  }
  /**
   * Handles client authentication and token issuance via the token endpoint
   * Supports authorization_code and refresh_token grant types
   * @param request - The HTTP request
   * @param env - Cloudflare Worker environment variables
   * @returns Response with token data or error
   */
  async handleTokenRequest(request, env) {
    if (request.method !== "POST") {
      return this.createErrorResponse("invalid_request", "Method not allowed", 405);
    }
    let contentType = request.headers.get("Content-Type") || "";
    let body = {};
    if (!contentType.includes("application/x-www-form-urlencoded")) {
      return this.createErrorResponse("invalid_request", "Content-Type must be application/x-www-form-urlencoded", 400);
    }
    const formData = await request.formData();
    for (const [key, value] of formData.entries()) {
      body[key] = value;
    }
    const authHeader = request.headers.get("Authorization");
    let clientId = "";
    let clientSecret = "";
    if (authHeader && authHeader.startsWith("Basic ")) {
      const credentials = atob(authHeader.substring(6));
      const [id, secret] = credentials.split(":");
      clientId = id;
      clientSecret = secret || "";
    } else {
      clientId = body.client_id;
      clientSecret = body.client_secret || "";
    }
    if (!clientId) {
      return this.createErrorResponse("invalid_client", "Client ID is required", 401);
    }
    const clientInfo = await this.getClient(env, clientId);
    if (!clientInfo) {
      return this.createErrorResponse("invalid_client", "Client not found", 401);
    }
    const isPublicClient = clientInfo.tokenEndpointAuthMethod === "none";
    if (!isPublicClient) {
      if (!clientSecret) {
        return this.createErrorResponse("invalid_client", "Client authentication failed: missing client_secret", 401);
      }
      if (!clientInfo.clientSecret) {
        return this.createErrorResponse(
          "invalid_client",
          "Client authentication failed: client has no registered secret",
          401
        );
      }
      const providedSecretHash = await hashSecret(clientSecret);
      if (providedSecretHash !== clientInfo.clientSecret) {
        return this.createErrorResponse("invalid_client", "Client authentication failed: invalid client_secret", 401);
      }
    }
    const grantType = body.grant_type;
    if (grantType === "authorization_code") {
      return this.handleAuthorizationCodeGrant(body, clientInfo, env);
    } else if (grantType === "refresh_token") {
      return this.handleRefreshTokenGrant(body, clientInfo, env);
    } else {
      return this.createErrorResponse("unsupported_grant_type", "Grant type not supported");
    }
  }
  /**
   * Handles the authorization code grant type
   * Exchanges an authorization code for access and refresh tokens
   * @param body - The parsed request body
   * @param clientInfo - The authenticated client information
   * @param env - Cloudflare Worker environment variables
   * @returns Response with token data or error
   */
  async handleAuthorizationCodeGrant(body, clientInfo, env) {
    const code = body.code;
    const redirectUri = body.redirect_uri;
    const codeVerifier = body.code_verifier;
    if (!code) {
      return this.createErrorResponse("invalid_request", "Authorization code is required");
    }
    const codeParts = code.split(":");
    if (codeParts.length !== 3) {
      return this.createErrorResponse("invalid_grant", "Invalid authorization code format");
    }
    const [userId, grantId, _] = codeParts;
    const grantKey = `grant:${userId}:${grantId}`;
    const grantData = await env.OAUTH_KV.get(grantKey, { type: "json" });
    if (!grantData) {
      return this.createErrorResponse("invalid_grant", "Grant not found or authorization code expired");
    }
    if (!grantData.authCodeId) {
      return this.createErrorResponse("invalid_grant", "Authorization code already used");
    }
    const codeHash = await hashSecret(code);
    if (codeHash !== grantData.authCodeId) {
      return this.createErrorResponse("invalid_grant", "Invalid authorization code");
    }
    if (grantData.clientId !== clientInfo.clientId) {
      return this.createErrorResponse("invalid_grant", "Client ID mismatch");
    }
    const isPkceEnabled = !!grantData.codeChallenge;
    if (!redirectUri && !isPkceEnabled) {
      return this.createErrorResponse("invalid_request", "redirect_uri is required when not using PKCE");
    }
    if (redirectUri && !clientInfo.redirectUris.includes(redirectUri)) {
      return this.createErrorResponse("invalid_grant", "Invalid redirect URI");
    }
    if (!isPkceEnabled && codeVerifier) {
      return this.createErrorResponse("invalid_request", "code_verifier provided for a flow that did not use PKCE");
    }
    if (isPkceEnabled) {
      if (!codeVerifier) {
        return this.createErrorResponse("invalid_request", "code_verifier is required for PKCE");
      }
      let calculatedChallenge;
      if (grantData.codeChallengeMethod === "S256") {
        const encoder = new TextEncoder();
        const data = encoder.encode(codeVerifier);
        const hashBuffer = await crypto.subtle.digest("SHA-256", data);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        calculatedChallenge = base64UrlEncode(String.fromCharCode(...hashArray));
      } else {
        calculatedChallenge = codeVerifier;
      }
      if (calculatedChallenge !== grantData.codeChallenge) {
        return this.createErrorResponse("invalid_grant", "Invalid PKCE code_verifier");
      }
    }
    const accessTokenSecret = generateRandomString(TOKEN_LENGTH);
    const refreshTokenSecret = generateRandomString(TOKEN_LENGTH);
    const accessToken = `${userId}:${grantId}:${accessTokenSecret}`;
    const refreshToken = `${userId}:${grantId}:${refreshTokenSecret}`;
    const accessTokenId = await generateTokenId(accessToken);
    const refreshTokenId = await generateTokenId(refreshToken);
    let accessTokenTTL = this.options.accessTokenTTL;
    const encryptionKey = await unwrapKeyWithToken(code, grantData.authCodeWrappedKey);
    let grantEncryptionKey = encryptionKey;
    let accessTokenEncryptionKey = encryptionKey;
    let encryptedAccessTokenProps = grantData.encryptedProps;
    if (this.options.tokenExchangeCallback) {
      const decryptedProps = await decryptProps(encryptionKey, grantData.encryptedProps);
      let grantProps = decryptedProps;
      let accessTokenProps = decryptedProps;
      const callbackOptions = {
        grantType: "authorization_code",
        clientId: clientInfo.clientId,
        userId,
        scope: grantData.scope,
        props: decryptedProps
      };
      const callbackResult = await Promise.resolve(this.options.tokenExchangeCallback(callbackOptions));
      if (callbackResult) {
        if (callbackResult.newProps) {
          grantProps = callbackResult.newProps;
          if (!callbackResult.accessTokenProps) {
            accessTokenProps = callbackResult.newProps;
          }
        }
        if (callbackResult.accessTokenProps) {
          accessTokenProps = callbackResult.accessTokenProps;
        }
        if (callbackResult.accessTokenTTL !== void 0) {
          accessTokenTTL = callbackResult.accessTokenTTL;
        }
      }
      const grantResult = await encryptProps(grantProps);
      grantData.encryptedProps = grantResult.encryptedData;
      grantEncryptionKey = grantResult.key;
      if (accessTokenProps !== grantProps) {
        const tokenResult = await encryptProps(accessTokenProps);
        encryptedAccessTokenProps = tokenResult.encryptedData;
        accessTokenEncryptionKey = tokenResult.key;
      } else {
        encryptedAccessTokenProps = grantData.encryptedProps;
        accessTokenEncryptionKey = grantEncryptionKey;
      }
    }
    const now = Math.floor(Date.now() / 1e3);
    const accessTokenExpiresAt = now + accessTokenTTL;
    const accessTokenWrappedKey = await wrapKeyWithToken(accessToken, accessTokenEncryptionKey);
    const refreshTokenWrappedKey = await wrapKeyWithToken(refreshToken, grantEncryptionKey);
    delete grantData.authCodeId;
    delete grantData.codeChallenge;
    delete grantData.codeChallengeMethod;
    delete grantData.authCodeWrappedKey;
    grantData.refreshTokenId = refreshTokenId;
    grantData.refreshTokenWrappedKey = refreshTokenWrappedKey;
    grantData.previousRefreshTokenId = void 0;
    grantData.previousRefreshTokenWrappedKey = void 0;
    await env.OAUTH_KV.put(grantKey, JSON.stringify(grantData));
    const accessTokenData = {
      id: accessTokenId,
      grantId,
      userId,
      createdAt: now,
      expiresAt: accessTokenExpiresAt,
      wrappedEncryptionKey: accessTokenWrappedKey,
      grant: {
        clientId: grantData.clientId,
        scope: grantData.scope,
        encryptedProps: encryptedAccessTokenProps
      }
    };
    await env.OAUTH_KV.put(`token:${userId}:${grantId}:${accessTokenId}`, JSON.stringify(accessTokenData), {
      expirationTtl: accessTokenTTL
    });
    return new Response(
      JSON.stringify({
        access_token: accessToken,
        token_type: "bearer",
        expires_in: accessTokenTTL,
        refresh_token: refreshToken,
        scope: grantData.scope.join(" ")
      }),
      {
        headers: { "Content-Type": "application/json" }
      }
    );
  }
  /**
   * Handles the refresh token grant type
   * Issues a new access token using a refresh token
   * @param body - The parsed request body
   * @param clientInfo - The authenticated client information
   * @param env - Cloudflare Worker environment variables
   * @returns Response with token data or error
   */
  async handleRefreshTokenGrant(body, clientInfo, env) {
    const refreshToken = body.refresh_token;
    if (!refreshToken) {
      return this.createErrorResponse("invalid_request", "Refresh token is required");
    }
    const tokenParts = refreshToken.split(":");
    if (tokenParts.length !== 3) {
      return this.createErrorResponse("invalid_grant", "Invalid token format");
    }
    const [userId, grantId, _] = tokenParts;
    const providedTokenHash = await generateTokenId(refreshToken);
    const grantKey = `grant:${userId}:${grantId}`;
    const grantData = await env.OAUTH_KV.get(grantKey, { type: "json" });
    if (!grantData) {
      return this.createErrorResponse("invalid_grant", "Grant not found");
    }
    const isCurrentToken = grantData.refreshTokenId === providedTokenHash;
    const isPreviousToken = grantData.previousRefreshTokenId === providedTokenHash;
    if (!isCurrentToken && !isPreviousToken) {
      return this.createErrorResponse("invalid_grant", "Invalid refresh token");
    }
    if (grantData.clientId !== clientInfo.clientId) {
      return this.createErrorResponse("invalid_grant", "Client ID mismatch");
    }
    const accessTokenSecret = generateRandomString(TOKEN_LENGTH);
    const newAccessToken = `${userId}:${grantId}:${accessTokenSecret}`;
    const accessTokenId = await generateTokenId(newAccessToken);
    const refreshTokenSecret = generateRandomString(TOKEN_LENGTH);
    const newRefreshToken = `${userId}:${grantId}:${refreshTokenSecret}`;
    const newRefreshTokenId = await generateTokenId(newRefreshToken);
    let accessTokenTTL = this.options.accessTokenTTL;
    let wrappedKeyToUse;
    if (isCurrentToken) {
      wrappedKeyToUse = grantData.refreshTokenWrappedKey;
    } else {
      wrappedKeyToUse = grantData.previousRefreshTokenWrappedKey;
    }
    const encryptionKey = await unwrapKeyWithToken(refreshToken, wrappedKeyToUse);
    let grantEncryptionKey = encryptionKey;
    let accessTokenEncryptionKey = encryptionKey;
    let encryptedAccessTokenProps = grantData.encryptedProps;
    if (this.options.tokenExchangeCallback) {
      const decryptedProps = await decryptProps(encryptionKey, grantData.encryptedProps);
      let grantProps = decryptedProps;
      let accessTokenProps = decryptedProps;
      const callbackOptions = {
        grantType: "refresh_token",
        clientId: clientInfo.clientId,
        userId,
        scope: grantData.scope,
        props: decryptedProps
      };
      const callbackResult = await Promise.resolve(this.options.tokenExchangeCallback(callbackOptions));
      let grantPropsChanged = false;
      if (callbackResult) {
        if (callbackResult.newProps) {
          grantProps = callbackResult.newProps;
          grantPropsChanged = true;
          if (!callbackResult.accessTokenProps) {
            accessTokenProps = callbackResult.newProps;
          }
        }
        if (callbackResult.accessTokenProps) {
          accessTokenProps = callbackResult.accessTokenProps;
        }
        if (callbackResult.accessTokenTTL !== void 0) {
          accessTokenTTL = callbackResult.accessTokenTTL;
        }
      }
      if (grantPropsChanged) {
        const grantResult = await encryptProps(grantProps);
        grantData.encryptedProps = grantResult.encryptedData;
        if (grantResult.key !== encryptionKey) {
          grantEncryptionKey = grantResult.key;
          wrappedKeyToUse = await wrapKeyWithToken(refreshToken, grantEncryptionKey);
        } else {
          grantEncryptionKey = grantResult.key;
        }
      }
      if (accessTokenProps !== grantProps) {
        const tokenResult = await encryptProps(accessTokenProps);
        encryptedAccessTokenProps = tokenResult.encryptedData;
        accessTokenEncryptionKey = tokenResult.key;
      } else {
        encryptedAccessTokenProps = grantData.encryptedProps;
        accessTokenEncryptionKey = grantEncryptionKey;
      }
    }
    const now = Math.floor(Date.now() / 1e3);
    const accessTokenExpiresAt = now + accessTokenTTL;
    const accessTokenWrappedKey = await wrapKeyWithToken(newAccessToken, accessTokenEncryptionKey);
    const newRefreshTokenWrappedKey = await wrapKeyWithToken(newRefreshToken, grantEncryptionKey);
    grantData.previousRefreshTokenId = providedTokenHash;
    grantData.previousRefreshTokenWrappedKey = wrappedKeyToUse;
    grantData.refreshTokenId = newRefreshTokenId;
    grantData.refreshTokenWrappedKey = newRefreshTokenWrappedKey;
    await env.OAUTH_KV.put(grantKey, JSON.stringify(grantData));
    const accessTokenData = {
      id: accessTokenId,
      grantId,
      userId,
      createdAt: now,
      expiresAt: accessTokenExpiresAt,
      wrappedEncryptionKey: accessTokenWrappedKey,
      grant: {
        clientId: grantData.clientId,
        scope: grantData.scope,
        encryptedProps: encryptedAccessTokenProps
      }
    };
    await env.OAUTH_KV.put(`token:${userId}:${grantId}:${accessTokenId}`, JSON.stringify(accessTokenData), {
      expirationTtl: accessTokenTTL
    });
    return new Response(
      JSON.stringify({
        access_token: newAccessToken,
        token_type: "bearer",
        expires_in: accessTokenTTL,
        refresh_token: newRefreshToken,
        scope: grantData.scope.join(" ")
      }),
      {
        headers: { "Content-Type": "application/json" }
      }
    );
  }
  /**
   * Handles the dynamic client registration endpoint (RFC 7591)
   * @param request - The HTTP request
   * @param env - Cloudflare Worker environment variables
   * @returns Response with client registration data or error
   */
  async handleClientRegistration(request, env) {
    if (!this.options.clientRegistrationEndpoint) {
      return this.createErrorResponse("not_implemented", "Client registration is not enabled", 501);
    }
    if (request.method !== "POST") {
      return this.createErrorResponse("invalid_request", "Method not allowed", 405);
    }
    const contentLength = parseInt(request.headers.get("Content-Length") || "0", 10);
    if (contentLength > 1048576) {
      return this.createErrorResponse("invalid_request", "Request payload too large, must be under 1 MiB", 413);
    }
    let clientMetadata;
    try {
      const text2 = await request.text();
      if (text2.length > 1048576) {
        return this.createErrorResponse("invalid_request", "Request payload too large, must be under 1 MiB", 413);
      }
      clientMetadata = JSON.parse(text2);
    } catch (error) {
      return this.createErrorResponse("invalid_request", "Invalid JSON payload", 400);
    }
    const validateStringField = (field) => {
      if (field === void 0) {
        return void 0;
      }
      if (typeof field !== "string") {
        throw new Error("Field must be a string");
      }
      return field;
    };
    const validateStringArray = (arr) => {
      if (arr === void 0) {
        return void 0;
      }
      if (!Array.isArray(arr)) {
        throw new Error("Field must be an array");
      }
      for (const item of arr) {
        if (typeof item !== "string") {
          throw new Error("All array elements must be strings");
        }
      }
      return arr;
    };
    const authMethod = validateStringField(clientMetadata.token_endpoint_auth_method) || "client_secret_basic";
    const isPublicClient = authMethod === "none";
    if (isPublicClient && this.options.disallowPublicClientRegistration) {
      return this.createErrorResponse("invalid_client_metadata", "Public client registration is not allowed");
    }
    const clientId = generateRandomString(16);
    let clientSecret;
    let hashedSecret;
    if (!isPublicClient) {
      clientSecret = generateRandomString(32);
      hashedSecret = await hashSecret(clientSecret);
    }
    let clientInfo;
    try {
      const redirectUris = validateStringArray(clientMetadata.redirect_uris);
      if (!redirectUris || redirectUris.length === 0) {
        throw new Error("At least one redirect URI is required");
      }
      clientInfo = {
        clientId,
        redirectUris,
        clientName: validateStringField(clientMetadata.client_name),
        logoUri: validateStringField(clientMetadata.logo_uri),
        clientUri: validateStringField(clientMetadata.client_uri),
        policyUri: validateStringField(clientMetadata.policy_uri),
        tosUri: validateStringField(clientMetadata.tos_uri),
        jwksUri: validateStringField(clientMetadata.jwks_uri),
        contacts: validateStringArray(clientMetadata.contacts),
        grantTypes: validateStringArray(clientMetadata.grant_types) || ["authorization_code", "refresh_token"],
        responseTypes: validateStringArray(clientMetadata.response_types) || ["code"],
        registrationDate: Math.floor(Date.now() / 1e3),
        tokenEndpointAuthMethod: authMethod
      };
      if (!isPublicClient && hashedSecret) {
        clientInfo.clientSecret = hashedSecret;
      }
    } catch (error) {
      return this.createErrorResponse(
        "invalid_client_metadata",
        error instanceof Error ? error.message : "Invalid client metadata"
      );
    }
    await env.OAUTH_KV.put(`client:${clientId}`, JSON.stringify(clientInfo));
    const response = {
      client_id: clientInfo.clientId,
      redirect_uris: clientInfo.redirectUris,
      client_name: clientInfo.clientName,
      logo_uri: clientInfo.logoUri,
      client_uri: clientInfo.clientUri,
      policy_uri: clientInfo.policyUri,
      tos_uri: clientInfo.tosUri,
      jwks_uri: clientInfo.jwksUri,
      contacts: clientInfo.contacts,
      grant_types: clientInfo.grantTypes,
      response_types: clientInfo.responseTypes,
      token_endpoint_auth_method: clientInfo.tokenEndpointAuthMethod,
      registration_client_uri: `${this.options.clientRegistrationEndpoint}/${clientId}`,
      client_id_issued_at: clientInfo.registrationDate
    };
    if (clientSecret) {
      response.client_secret = clientSecret;
    }
    return new Response(JSON.stringify(response), {
      status: 201,
      headers: { "Content-Type": "application/json" }
    });
  }
  /**
   * Handles API requests by validating the access token and calling the API handler
   * @param request - The HTTP request
   * @param env - Cloudflare Worker environment variables
   * @param ctx - Cloudflare Worker execution context
   * @returns Response from the API handler or error
   */
  async handleApiRequest(request, env, ctx) {
    const authHeader = request.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return this.createErrorResponse("invalid_token", "Missing or invalid access token", 401, {
        "WWW-Authenticate": 'Bearer realm="OAuth", error="invalid_token", error_description="Missing or invalid access token"'
      });
    }
    const accessToken = authHeader.substring(7);
    const tokenParts = accessToken.split(":");
    if (tokenParts.length !== 3) {
      return this.createErrorResponse("invalid_token", "Invalid token format", 401, {
        "WWW-Authenticate": 'Bearer realm="OAuth", error="invalid_token"'
      });
    }
    const [userId, grantId, _] = tokenParts;
    const accessTokenId = await generateTokenId(accessToken);
    const tokenKey = `token:${userId}:${grantId}:${accessTokenId}`;
    const tokenData = await env.OAUTH_KV.get(tokenKey, { type: "json" });
    if (!tokenData) {
      return this.createErrorResponse("invalid_token", "Invalid access token", 401, {
        "WWW-Authenticate": 'Bearer realm="OAuth", error="invalid_token"'
      });
    }
    const now = Math.floor(Date.now() / 1e3);
    if (tokenData.expiresAt < now) {
      return this.createErrorResponse("invalid_token", "Access token expired", 401, {
        "WWW-Authenticate": 'Bearer realm="OAuth", error="invalid_token"'
      });
    }
    const encryptionKey = await unwrapKeyWithToken(accessToken, tokenData.wrappedEncryptionKey);
    const decryptedProps = await decryptProps(encryptionKey, tokenData.grant.encryptedProps);
    ctx.props = decryptedProps;
    if (!env.OAUTH_PROVIDER) {
      env.OAUTH_PROVIDER = this.createOAuthHelpers(env);
    }
    const url = new URL(request.url);
    const apiHandler2 = this.findApiHandlerForUrl(url);
    if (!apiHandler2) {
      return this.createErrorResponse("invalid_request", "No handler found for API route", 404);
    }
    if (apiHandler2.type === 0) {
      return apiHandler2.handler.fetch(request, env, ctx);
    } else {
      const handler = new apiHandler2.handler(ctx, env);
      return handler.fetch(request);
    }
  }
  /**
   * Creates the helper methods object for OAuth operations
   * This is passed to the handler functions to allow them to interact with the OAuth system
   * @param env - Cloudflare Worker environment variables
   * @returns An instance of OAuthHelpers
   */
  createOAuthHelpers(env) {
    return new OAuthHelpersImpl(env, this);
  }
  /**
   * Fetches client information from KV storage
   * This method is not private because `OAuthHelpers` needs to call it. Note that since
   * `OAuthProviderImpl` is not exposed outside this module, this is still effectively
   * module-private.
   * @param env - Cloudflare Worker environment variables
   * @param clientId - The client ID to look up
   * @returns The client information, or null if not found
   */
  getClient(env, clientId) {
    const clientKey = `client:${clientId}`;
    return env.OAUTH_KV.get(clientKey, { type: "json" });
  }
  /**
   * Helper function to create OAuth error responses
   * @param code - OAuth error code (e.g., 'invalid_request', 'invalid_token')
   * @param description - Human-readable error description
   * @param status - HTTP status code (default: 400)
   * @param headers - Additional headers to include
   * @returns A Response object with the error
   */
  createErrorResponse(code, description, status = 400, headers = {}) {
    const customErrorResponse = this.options.onError?.({ code, description, status, headers });
    if (customErrorResponse) return customErrorResponse;
    const body = JSON.stringify({
      error: code,
      error_description: description
    });
    return new Response(body, {
      status,
      headers: {
        "Content-Type": "application/json",
        ...headers
      }
    });
  }
};
var DEFAULT_ACCESS_TOKEN_TTL = 60 * 60;
var TOKEN_LENGTH = 32;
async function hashSecret(secret) {
  return generateTokenId(secret);
}
function generateRandomString(length) {
  const characters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let result = "";
  const values = new Uint8Array(length);
  crypto.getRandomValues(values);
  for (let i = 0; i < length; i++) {
    result += characters.charAt(values[i] % characters.length);
  }
  return result;
}
async function generateTokenId(token) {
  const encoder = new TextEncoder();
  const data = encoder.encode(token);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hashHex = hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  return hashHex;
}
function base64UrlEncode(str) {
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}
function arrayBufferToBase64(buffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)));
}
function base64ToArrayBuffer(base64) {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}
async function encryptProps(data) {
  const key = await crypto.subtle.generateKey(
    {
      name: "AES-GCM",
      length: 256
    },
    true,
    // extractable
    ["encrypt", "decrypt"]
  );
  const iv = new Uint8Array(12);
  const jsonData = JSON.stringify(data);
  const encoder = new TextEncoder();
  const encodedData = encoder.encode(jsonData);
  const encryptedBuffer = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv
    },
    key,
    encodedData
  );
  return {
    encryptedData: arrayBufferToBase64(encryptedBuffer),
    key
  };
}
async function decryptProps(key, encryptedData) {
  const encryptedBuffer = base64ToArrayBuffer(encryptedData);
  const iv = new Uint8Array(12);
  const decryptedBuffer = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv
    },
    key,
    encryptedBuffer
  );
  const decoder = new TextDecoder();
  const jsonData = decoder.decode(decryptedBuffer);
  return JSON.parse(jsonData);
}
var WRAPPING_KEY_HMAC_KEY = new Uint8Array([
  34,
  126,
  38,
  134,
  141,
  241,
  225,
  109,
  128,
  112,
  234,
  23,
  151,
  91,
  71,
  166,
  130,
  24,
  250,
  135,
  40,
  174,
  222,
  133,
  181,
  29,
  74,
  217,
  150,
  202,
  202,
  67
]);
async function deriveKeyFromToken(tokenStr) {
  const encoder = new TextEncoder();
  const hmacKey2 = await crypto.subtle.importKey(
    "raw",
    WRAPPING_KEY_HMAC_KEY,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const hmacResult = await crypto.subtle.sign("HMAC", hmacKey2, encoder.encode(tokenStr));
  return await crypto.subtle.importKey(
    "raw",
    hmacResult,
    { name: "AES-KW" },
    false,
    // not extractable
    ["wrapKey", "unwrapKey"]
  );
}
async function wrapKeyWithToken(tokenStr, keyToWrap) {
  const wrappingKey = await deriveKeyFromToken(tokenStr);
  const wrappedKeyBuffer = await crypto.subtle.wrapKey("raw", keyToWrap, wrappingKey, { name: "AES-KW" });
  return arrayBufferToBase64(wrappedKeyBuffer);
}
async function unwrapKeyWithToken(tokenStr, wrappedKeyBase64) {
  const wrappingKey = await deriveKeyFromToken(tokenStr);
  const wrappedKeyBuffer = base64ToArrayBuffer(wrappedKeyBase64);
  return await crypto.subtle.unwrapKey(
    "raw",
    wrappedKeyBuffer,
    wrappingKey,
    { name: "AES-KW" },
    { name: "AES-GCM" },
    true,
    // extractable
    ["encrypt", "decrypt"]
  );
}
var OAuthHelpersImpl = class {
  /**
   * Creates a new OAuthHelpers instance
   * @param env - Cloudflare Worker environment variables
   * @param provider - Reference to the parent provider instance
   */
  constructor(env, provider) {
    this.env = env;
    this.provider = provider;
  }
  /**
   * Parses an OAuth authorization request from the HTTP request
   * @param request - The HTTP request containing OAuth parameters
   * @returns The parsed authorization request parameters
   */
  async parseAuthRequest(request) {
    const url = new URL(request.url);
    const responseType = url.searchParams.get("response_type") || "";
    const clientId = url.searchParams.get("client_id") || "";
    const redirectUri = url.searchParams.get("redirect_uri") || "";
    const scope = (url.searchParams.get("scope") || "").split(" ").filter(Boolean);
    const state = url.searchParams.get("state") || "";
    const codeChallenge = url.searchParams.get("code_challenge") || void 0;
    const codeChallengeMethod = url.searchParams.get("code_challenge_method") || "plain";
    if (responseType === "token" && !this.provider.options.allowImplicitFlow) {
      throw new Error("The implicit grant flow is not enabled for this provider");
    }
    if (clientId) {
      const clientInfo = await this.lookupClient(clientId);
      if (clientInfo && redirectUri) {
        if (!clientInfo.redirectUris.includes(redirectUri)) {
          throw new Error(
            `Invalid redirect URI. The redirect URI provided does not match any registered URI for this client.`
          );
        }
      }
    }
    return {
      responseType,
      clientId,
      redirectUri,
      scope,
      state,
      codeChallenge,
      codeChallengeMethod
    };
  }
  /**
   * Looks up a client by its client ID
   * @param clientId - The client ID to look up
   * @returns A Promise resolving to the client info, or null if not found
   */
  async lookupClient(clientId) {
    return await this.provider.getClient(this.env, clientId);
  }
  /**
   * Completes an authorization request by creating a grant and either:
   * - For authorization code flow: generating an authorization code
   * - For implicit flow: generating an access token directly
   * @param options - Options specifying the grant details
   * @returns A Promise resolving to an object containing the redirect URL
   */
  async completeAuthorization(options) {
    const grantId = generateRandomString(16);
    const { encryptedData, key: encryptionKey } = await encryptProps(options.props);
    const now = Math.floor(Date.now() / 1e3);
    if (options.request.responseType === "token") {
      const accessTokenSecret = generateRandomString(TOKEN_LENGTH);
      const accessToken = `${options.userId}:${grantId}:${accessTokenSecret}`;
      const accessTokenId = await generateTokenId(accessToken);
      const accessTokenTTL = this.provider.options.accessTokenTTL || DEFAULT_ACCESS_TOKEN_TTL;
      const accessTokenExpiresAt = now + accessTokenTTL;
      const accessTokenWrappedKey = await wrapKeyWithToken(accessToken, encryptionKey);
      const grant = {
        id: grantId,
        clientId: options.request.clientId,
        userId: options.userId,
        scope: options.scope,
        metadata: options.metadata,
        encryptedProps: encryptedData,
        createdAt: now
      };
      const grantKey = `grant:${options.userId}:${grantId}`;
      await this.env.OAUTH_KV.put(grantKey, JSON.stringify(grant));
      const accessTokenData = {
        id: accessTokenId,
        grantId,
        userId: options.userId,
        createdAt: now,
        expiresAt: accessTokenExpiresAt,
        wrappedEncryptionKey: accessTokenWrappedKey,
        grant: {
          clientId: options.request.clientId,
          scope: options.scope,
          encryptedProps: encryptedData
        }
      };
      await this.env.OAUTH_KV.put(
        `token:${options.userId}:${grantId}:${accessTokenId}`,
        JSON.stringify(accessTokenData),
        { expirationTtl: accessTokenTTL }
      );
      const redirectUrl = new URL(options.request.redirectUri);
      const fragment = new URLSearchParams();
      fragment.set("access_token", accessToken);
      fragment.set("token_type", "bearer");
      fragment.set("expires_in", accessTokenTTL.toString());
      fragment.set("scope", options.scope.join(" "));
      if (options.request.state) {
        fragment.set("state", options.request.state);
      }
      redirectUrl.hash = fragment.toString();
      return { redirectTo: redirectUrl.toString() };
    } else {
      const authCodeSecret = generateRandomString(32);
      const authCode = `${options.userId}:${grantId}:${authCodeSecret}`;
      const authCodeId = await hashSecret(authCode);
      const authCodeWrappedKey = await wrapKeyWithToken(authCode, encryptionKey);
      const grant = {
        id: grantId,
        clientId: options.request.clientId,
        userId: options.userId,
        scope: options.scope,
        metadata: options.metadata,
        encryptedProps: encryptedData,
        createdAt: now,
        authCodeId,
        // Store the auth code hash in the grant
        authCodeWrappedKey,
        // Store the wrapped key
        // Store PKCE parameters if provided
        codeChallenge: options.request.codeChallenge,
        codeChallengeMethod: options.request.codeChallengeMethod
      };
      const grantKey = `grant:${options.userId}:${grantId}`;
      const codeExpiresIn = 600;
      await this.env.OAUTH_KV.put(grantKey, JSON.stringify(grant), { expirationTtl: codeExpiresIn });
      const redirectUrl = new URL(options.request.redirectUri);
      redirectUrl.searchParams.set("code", authCode);
      if (options.request.state) {
        redirectUrl.searchParams.set("state", options.request.state);
      }
      return { redirectTo: redirectUrl.toString() };
    }
  }
  /**
   * Creates a new OAuth client
   * @param clientInfo - Partial client information to create the client with
   * @returns A Promise resolving to the created client info
   */
  async createClient(clientInfo) {
    const clientId = generateRandomString(16);
    const tokenEndpointAuthMethod = clientInfo.tokenEndpointAuthMethod || "client_secret_basic";
    const isPublicClient = tokenEndpointAuthMethod === "none";
    const newClient = {
      clientId,
      redirectUris: clientInfo.redirectUris || [],
      clientName: clientInfo.clientName,
      logoUri: clientInfo.logoUri,
      clientUri: clientInfo.clientUri,
      policyUri: clientInfo.policyUri,
      tosUri: clientInfo.tosUri,
      jwksUri: clientInfo.jwksUri,
      contacts: clientInfo.contacts,
      grantTypes: clientInfo.grantTypes || ["authorization_code", "refresh_token"],
      responseTypes: clientInfo.responseTypes || ["code"],
      registrationDate: Math.floor(Date.now() / 1e3),
      tokenEndpointAuthMethod
    };
    let clientSecret;
    if (!isPublicClient) {
      clientSecret = generateRandomString(32);
      newClient.clientSecret = await hashSecret(clientSecret);
    }
    await this.env.OAUTH_KV.put(`client:${clientId}`, JSON.stringify(newClient));
    const clientResponse = { ...newClient };
    if (!isPublicClient && clientSecret) {
      clientResponse.clientSecret = clientSecret;
    }
    return clientResponse;
  }
  /**
   * Lists all registered OAuth clients with pagination support
   * @param options - Optional pagination parameters (limit and cursor)
   * @returns A Promise resolving to the list result with items and optional cursor
   */
  async listClients(options) {
    const listOptions = {
      prefix: "client:"
    };
    if (options?.limit !== void 0) {
      listOptions.limit = options.limit;
    }
    if (options?.cursor !== void 0) {
      listOptions.cursor = options.cursor;
    }
    const response = await this.env.OAUTH_KV.list(listOptions);
    const clients = [];
    const promises = response.keys.map(async (key) => {
      const clientId = key.name.substring("client:".length);
      const client = await this.provider.getClient(this.env, clientId);
      if (client) {
        clients.push(client);
      }
    });
    await Promise.all(promises);
    return {
      items: clients,
      cursor: response.list_complete ? void 0 : response.cursor
    };
  }
  /**
   * Updates an existing OAuth client
   * @param clientId - The ID of the client to update
   * @param updates - Partial client information with fields to update
   * @returns A Promise resolving to the updated client info, or null if not found
   */
  async updateClient(clientId, updates) {
    const client = await this.provider.getClient(this.env, clientId);
    if (!client) {
      return null;
    }
    let authMethod = updates.tokenEndpointAuthMethod || client.tokenEndpointAuthMethod || "client_secret_basic";
    const isPublicClient = authMethod === "none";
    let secretToStore = client.clientSecret;
    let originalSecret = void 0;
    if (isPublicClient) {
      secretToStore = void 0;
    } else if (updates.clientSecret) {
      originalSecret = updates.clientSecret;
      secretToStore = await hashSecret(updates.clientSecret);
    }
    const updatedClient = {
      ...client,
      ...updates,
      clientId: client.clientId,
      // Ensure clientId doesn't change
      tokenEndpointAuthMethod: authMethod
      // Use determined auth method
    };
    if (!isPublicClient && secretToStore) {
      updatedClient.clientSecret = secretToStore;
    } else {
      delete updatedClient.clientSecret;
    }
    await this.env.OAUTH_KV.put(`client:${clientId}`, JSON.stringify(updatedClient));
    const response = { ...updatedClient };
    if (!isPublicClient && originalSecret) {
      response.clientSecret = originalSecret;
    }
    return response;
  }
  /**
   * Deletes an OAuth client
   * @param clientId - The ID of the client to delete
   * @returns A Promise resolving when the deletion is confirmed.
   */
  async deleteClient(clientId) {
    await this.env.OAUTH_KV.delete(`client:${clientId}`);
  }
  /**
   * Lists all authorization grants for a specific user with pagination support
   * Returns a summary of each grant without sensitive information
   * @param userId - The ID of the user whose grants to list
   * @param options - Optional pagination parameters (limit and cursor)
   * @returns A Promise resolving to the list result with grant summaries and optional cursor
   */
  async listUserGrants(userId, options) {
    const listOptions = {
      prefix: `grant:${userId}:`
    };
    if (options?.limit !== void 0) {
      listOptions.limit = options.limit;
    }
    if (options?.cursor !== void 0) {
      listOptions.cursor = options.cursor;
    }
    const response = await this.env.OAUTH_KV.list(listOptions);
    const grantSummaries = [];
    const promises = response.keys.map(async (key) => {
      const grantData = await this.env.OAUTH_KV.get(key.name, { type: "json" });
      if (grantData) {
        const summary = {
          id: grantData.id,
          clientId: grantData.clientId,
          userId: grantData.userId,
          scope: grantData.scope,
          metadata: grantData.metadata,
          createdAt: grantData.createdAt
        };
        grantSummaries.push(summary);
      }
    });
    await Promise.all(promises);
    return {
      items: grantSummaries,
      cursor: response.list_complete ? void 0 : response.cursor
    };
  }
  /**
   * Revokes an authorization grant and all its associated access tokens
   * @param grantId - The ID of the grant to revoke
   * @param userId - The ID of the user who owns the grant
   * @returns A Promise resolving when the revocation is confirmed.
   */
  async revokeGrant(grantId, userId) {
    const grantKey = `grant:${userId}:${grantId}`;
    const tokenPrefix = `token:${userId}:${grantId}:`;
    let cursor;
    let allTokensDeleted = false;
    while (!allTokensDeleted) {
      const listOptions = {
        prefix: tokenPrefix
      };
      if (cursor) {
        listOptions.cursor = cursor;
      }
      const result = await this.env.OAUTH_KV.list(listOptions);
      if (result.keys.length > 0) {
        await Promise.all(
          result.keys.map((key) => {
            return this.env.OAUTH_KV.delete(key.name);
          })
        );
      }
      if (result.list_complete) {
        allTokensDeleted = true;
      } else {
        cursor = result.cursor;
      }
    }
    await this.env.OAUTH_KV.delete(grantKey);
  }
};
var oauth_provider_default = OAuthProvider;

// src/helpers.js
var STALE_AFTER_MIN = 30;
var ageMinutes = (lastPush, now = Date.now()) => lastPush ? Math.max(0, Math.round((now - lastPush) / 6e4)) : null;
var human = (min) => min >= 2880 ? `${Math.round(min / 1440)} days` : min >= 120 ? `${Math.round(min / 60)} hours` : `${min} minutes`;
function staleWarning(lastPush, now = Date.now()) {
  const m = ageMinutes(lastPush, now);
  if (m === null) return "Kula has never pushed to this online copy, so it is empty. Open Kula on the laptop and press Back up now in Settings > Online copy.";
  if (m < STALE_AFTER_MIN) return null;
  return `Heads up: this is a copy of the vault from ${human(m)} ago, so notes written since may be missing or out of date. Open Kula on the laptop (it pushes on a timer) or press Back up now in Settings > Online copy.`;
}
function statusExtras(s, now = Date.now()) {
  const m = ageMinutes(s.lastPush, now);
  const stale = m === null || m >= STALE_AFTER_MIN;
  const oldest = s.oldestPending ? Math.max(0, Math.round((now - s.oldestPending) / 6e4)) : null;
  return {
    lastPushAgo: m === null ? "never" : `${m} min`,
    lastPushAt: s.lastPush ? new Date(s.lastPush).toISOString() : null,
    source: "mirror (a copy as of lastPushAt, not the live vault)",
    stale,
    summary: stale ? staleWarning(s.lastPush, now) : "Fresh: Kula pushed recently.",
    pendingNote: s.pendingChanges ? `${s.pendingChanges} proposed change(s) are waiting${oldest !== null ? ` (oldest ${human(oldest)})` : ""}. They are applied only when Rohan accepts them in Kula's suggestions list, so they stay pending while he hasn't looked.` : void 0
  };
}
function outline(text2) {
  const out = [];
  let offset = 0, inFence = false;
  const lines = String(text2).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*(```|~~~)/.test(l)) inFence = !inFence;
    const m = !inFence && /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (m) out.push({ level: m[1].length, heading: m[2], line: i + 1, offset });
    offset += l.length + 1;
  }
  return out;
}
function frontmatter(text2) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text2));
  if (!m) return {};
  const out = {};
  for (const l of m[1].split(/\r?\n/)) {
    const k = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(l);
    if (k) out[k[1]] = k[2];
  }
  return out;
}
function frontmatterFull(text2) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text2));
  const props = {}, tags = [], aliases = [];
  if (!m) return { props, tags, aliases };
  let listKey = null;
  const push = (k, v) => {
    v = String(v).trim().replace(/^["']|["']$/g, "").replace(/^#/, "");
    if (!v) return;
    if (k === "tags" || k === "tag") tags.push(v);
    if (k === "aliases" || k === "alias") aliases.push(v);
    (props[k] ||= []).push(v);
  };
  for (const l of m[1].split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(l);
    if (item && listKey) {
      push(listKey, item[1]);
      continue;
    }
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(l);
    if (!kv) continue;
    listKey = kv[1].toLowerCase();
    const v = kv[2].trim();
    if (!v) continue;
    if (v.startsWith("[") && v.endsWith("]")) for (const x of v.slice(1, -1).split(",")) push(listKey, x);
    else push(listKey, v);
  }
  return { props, tags, aliases };
}
function hasTag(text2, tag) {
  const want = String(tag).replace(/^#/, "").toLowerCase();
  const ok = (t) => {
    t = t.toLowerCase();
    return t === want || t.startsWith(want + "/");
  };
  if (frontmatterFull(text2).tags.some(ok)) return true;
  const body = String(text2).replace(/^---\r?\n[\s\S]*?\r?\n---/, "");
  for (const m of body.matchAll(/(?:^|\s)#([A-Za-z][\w/-]*)/g)) if (ok(m[1])) return true;
  return false;
}
function hasProperty(text2, key, value) {
  const vals = frontmatterFull(text2).props[String(key).toLowerCase()];
  if (!vals) return false;
  return value === void 0 || value === null || value === "" ? true : vals.some((v) => v.toLowerCase() === String(value).toLowerCase());
}
var pageOf = (text2, index) => {
  let n = 1;
  for (let i = text2.indexOf("\f"); i >= 0 && i < index; i = text2.indexOf("\f", i + 1)) n++;
  return n;
};
function pagesSlice(text2, spec) {
  const pages = String(text2).split("\f");
  const want = /* @__PURE__ */ new Set();
  for (const part of String(spec).split(",")) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(part);
    if (!m) return null;
    const a = +m[1], b = m[2] ? +m[2] : a;
    for (let p = a; p <= Math.min(b, a + 200); p++) want.add(p);
  }
  const out = [];
  for (const p of [...want].sort((x, y) => x - y)) if (p >= 1 && p <= pages.length) out.push({ page: p, text: pages[p - 1] });
  return { totalPages: pages.length, pages: out };
}
var baseName = (s) => String(s).replace(/\\/g, "/").split("/").pop().replace(/\.md$/i, "").trim().toLowerCase();
function linkTargets(text2) {
  const out = /* @__PURE__ */ new Set();
  const t = String(text2);
  for (const m of t.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)) out.add(baseName(m[1]));
  for (const m of t.matchAll(/\]\(([^)\s]+?\.md)(?:#[^)]*)?\)/gi)) {
    try {
      out.add(baseName(decodeURIComponent(m[1])));
    } catch {
      out.add(baseName(m[1]));
    }
  }
  return out;
}
var normTitle = (path) => baseName(path).normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function sectionOf(text2, heading) {
  const lines = String(text2).split("\n");
  const want = String(heading).trim().toLowerCase();
  const i = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#{1,6}\s+/, "").trim().toLowerCase() === want);
  if (i < 0) return null;
  const level = lines[i].match(/^#+/)[0].length;
  let j = i + 1;
  while (j < lines.length && !(/^#{1,6}\s/.test(lines[j]) && lines[j].match(/^#+/)[0].length <= level)) j++;
  return lines.slice(i + 1, j).join("\n");
}
function folderCounts(paths, prefix = "") {
  const pre = String(prefix).replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const folders = /* @__PURE__ */ new Map();
  const files = [];
  for (const p of paths) {
    const norm = p.path.replace(/\\/g, "/");
    if (pre && !norm.toLowerCase().startsWith(pre.toLowerCase() + "/")) continue;
    const rest = pre ? norm.slice(pre.length + 1) : norm;
    const slash = rest.indexOf("/");
    if (slash < 0) {
      files.push({ name: rest, kind: p.kind, mtime: p.mtime });
      continue;
    }
    const name = rest.slice(0, slash);
    const f = folders.get(name) || { name, notes: 0, pdfs: 0, newest: 0 };
    p.kind === "pdf" ? f.pdfs++ : f.notes++;
    f.newest = Math.max(f.newest, p.mtime || 0);
    folders.set(name, f);
  }
  return { folder: pre, folders: [...folders.values()].sort((a, b) => a.name.localeCompare(b.name)), files: files.sort((a, b) => a.name.localeCompare(b.name)) };
}
function agoText(ms, now = Date.now()) {
  const diff = Math.round((now - Number(ms)) / 1e3);
  if (!Number.isFinite(diff) || !ms) return "";
  const abs = Math.abs(diff);
  if (abs < 60) return "just now";
  const [unit, size] = abs < 3600 ? ["minute", 60] : abs < 86400 ? ["hour", 3600] : abs < 86400 * 60 ? ["day", 86400] : abs < 86400 * 730 ? ["month", 86400 * 30.44] : ["year", 86400 * 365.25];
  const n = Math.max(1, Math.round(abs / size));
  const label = `${n} ${unit}${n === 1 ? "" : "s"}`;
  return diff >= 0 ? `${label} ago` : `in ${label}`;
}
function nowInfo(timeZone, date = /* @__PURE__ */ new Date()) {
  let tz = timeZone || "UTC";
  let local;
  try {
    local = new Intl.DateTimeFormat("en-US", { timeZone: tz, dateStyle: "full", timeStyle: "short" }).format(date);
  } catch {
    tz = "UTC";
    local = new Intl.DateTimeFormat("en-US", { timeZone: tz, dateStyle: "full", timeStyle: "short" }).format(date);
  }
  return { iso: date.toISOString(), local, timezone: tz, note: tz === "UTC" ? "UTC, because this online copy does not know your time zone. Pass timezone (for example America/Chicago) to see local time." : void 0 };
}

// src/tools.js
var READ = { readOnlyHint: true, openWorldHint: false };
var TOOLS = [
  {
    name: "kula_now",
    description: "The current date and time (UTC unless you pass a timezone like America/Chicago). Use it whenever how long ago something happened matters. File lists show 'ago' relative to it.",
    inputSchema: { type: "object", properties: { timezone: { type: "string" } } },
    annotations: READ
  },
  {
    name: "kula_status",
    description: "How fresh the mirror of Kula is: note and PDF counts, when the laptop/phone last pushed, and how many proposed changes are waiting to be applied. Call this first if results look stale.",
    inputSchema: { type: "object", properties: {} },
    annotations: READ
  },
  {
    name: "kula_search",
    description: "Full-text search across all notes and PDF text in Kula (stemmed, prefix-matches the last word). Returns paths with a highlighted snippet. Use for 'where did I write about X'.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 50 } }, required: ["query"] },
    annotations: READ
  },
  {
    name: "kula_list",
    description: "List files, newest first. Filter by folder prefix, part of the name, kind ('md' notes or 'pdf'), or since (epoch ms: only files changed after that). Returns {total, returned, hasMore, files}; page with offset. Folder paths may use / or \\ and are relative to the vault root.",
    inputSchema: { type: "object", properties: { folder: { type: "string" }, query: { type: "string" }, kind: { type: "string", enum: ["md", "pdf"] }, since: { type: "integer", minimum: 0 }, offset: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: 500 } } },
    annotations: READ
  },
  {
    name: "kula_read",
    description: `Read a note or a PDF's extracted text by path (as returned by kula_list/kula_search). Long files come in pages: pass offset=nextOffset to continue. PDF pages are separated by a form-feed character. Pass outline=true to get only the headings (with line numbers and offsets) and frontmatter, without the text. For a PDF, pass pages (e.g. "3-5, 9") to get just those pages with their numbers.`,
    inputSchema: { type: "object", properties: { path: { type: "string" }, offset: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: 2e5 }, outline: { type: "boolean" }, pages: { type: "string" } }, required: ["path"] },
    annotations: READ
  },
  {
    name: "kula_read_many",
    description: "Read up to 20 notes or PDFs in one call. Each file is cut at limit characters (default 20000); a file that is missing comes back with an error entry instead of failing the whole call.",
    inputSchema: { type: "object", properties: { paths: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 20 }, limit: { type: "integer", minimum: 1, maximum: 1e5 } }, required: ["paths"] },
    annotations: READ
  },
  {
    name: "kula_grep",
    description: "Regex search over note lines (case-insensitive). Use when you need exact strings, tags like #exam, or TODO lines rather than ranked search. The result says how many notes were searched out of how many exist (fullyScanned); narrow with folder if it is not full.",
    inputSchema: { type: "object", properties: { pattern: { type: "string" }, folder: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 100 } }, required: ["pattern"] },
    annotations: READ
  },
  {
    name: "kula_backlinks",
    description: "Notes that link to a given note ([[wiki links]] or markdown links), including links through the note's front matter aliases. Pass heading to keep only links to that heading ([[Note#Heading]]), e.g. before renaming it. Says how many notes were searched.",
    inputSchema: { type: "object", properties: { path: { type: "string" }, heading: { type: "string" } }, required: ["path"] },
    annotations: READ
  },
  {
    name: "kula_propose_change",
    description: "Propose an edit to a note. Nothing changes immediately: the change is queued, and Kula applies it (with undo and history) once its owner accepts it in the suggestions list in Kula on a device that is online. Sending the same change twice returns the first one (duplicate: true) instead of queuing it again. op: 'append' adds to the end, 'create' makes a new note, 'replace_section' swaps the body under a heading, 'delete' moves a note to _Quarantine (never erased, Undo brings it back), 'move' renames or moves a note to `to` and fixes [[links]] to it. Check kula_change_status afterwards.",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["append", "create", "replace_section", "delete", "move"] },
        path: { type: "string", description: "Relative .md path inside the vault." },
        content: { type: "string", description: "The text. Not needed for delete or move." },
        to: { type: "string", description: "New relative .md path. Required for move." },
        heading: { type: "string", description: "Required for replace_section." },
        note: { type: "string", description: "Why, shown to the user when they review." }
      },
      required: ["op", "path"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: "kula_propose_batch",
    description: "Propose 1 to 15 changes that belong together (for example a note, its question set, its hub link and a Journey link). Each change has the same fields as kula_propose_change. Every change is checked first: if any is refused, nothing is queued. Kula applies the whole group all-or-nothing (if one fails, the ones already applied are undone), shows it as one row to accept, and one Undo reverses it. Sending the same group twice returns the first.",
    inputSchema: {
      type: "object",
      properties: {
        changes: { type: "array", minItems: 1, maxItems: 15, items: { type: "object", properties: {
          op: { type: "string", enum: ["append", "create", "replace_section", "delete", "move"] },
          path: { type: "string" },
          content: { type: "string" },
          heading: { type: "string" },
          to: { type: "string" }
        }, required: ["op", "path"] } },
        note: { type: "string", description: "Why, shown to the user when they review." }
      },
      required: ["changes"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: "kula_diff",
    description: "What a waiting change would do, set against the note as the mirror holds it: the new text for an append or create, the old and new section for replace_section, and any reason it would be rejected (note missing, heading not found, note already exists). Give the change id from kula_propose_change or kula_change_status.",
    inputSchema: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    annotations: READ
  },
  {
    name: "kula_find_notes",
    description: "Find notes by tag (front matter or inline, e.g. exam/6 also matches exam/6/x) and/or front matter property (e.g. property status, value active). Use instead of grepping for tags. Says whether every note in scope was checked.",
    inputSchema: { type: "object", properties: { tag: { type: "string" }, property: { type: "string" }, value: { type: "string" }, folder: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 200 } } },
    annotations: READ
  },
  {
    name: "kula_folders",
    description: "Count notes and PDFs by sub-folder (and files directly inside) for a folder, or the vault root. A quick way to check what exists without listing hundreds of paths.",
    inputSchema: { type: "object", properties: { folder: { type: "string" } } },
    annotations: READ
  },
  {
    name: "kula_orphans",
    description: "Notes that no other note links to (by name or alias), newest first, so new notes that no hub or Journey picked up are found at once. Narrow with folder.",
    inputSchema: { type: "object", properties: { folder: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 500 } } },
    annotations: READ
  },
  {
    name: "kula_duplicates",
    description: "Notes or PDFs that share a title once case, punctuation and dashes are ignored, plus anything inside _duplicates folders. Catches the em-dash twin folder and copied PDFs.",
    inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 500 } } },
    annotations: READ
  },
  {
    name: "kula_change_status",
    description: "Whether a proposed change has been applied by Kula yet. Give an id for one change, or no id to list the 30 most recent changes (newest first) with their status.",
    inputSchema: { type: "object", properties: { id: { type: "integer" } } },
    annotations: READ
  }
];
var text = (obj) => ({ content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 1) }] });
var fail = (msg) => ({ isError: true, content: [{ type: "text", text: msg }] });
var READ_TOOLS = /* @__PURE__ */ new Set(["kula_search", "kula_list", "kula_read", "kula_read_many", "kula_grep", "kula_backlinks", "kula_find_notes", "kula_folders", "kula_orphans", "kula_duplicates", "kula_diff"]);
async function callTool(name, a, mirror) {
  const res = await run(name, a, mirror);
  if (!READ_TOOLS.has(name)) return res;
  try {
    const warn = staleWarning((await mirror.status()).lastPush);
    if (warn) res.content = [{ type: "text", text: warn }, ...res.content];
  } catch {
  }
  return res;
}
async function run(name, a, mirror) {
  a = a || {};
  try {
    switch (name) {
      case "kula_status": {
        const s = await mirror.status();
        return text({ ...s, ...statusExtras(s), now: nowInfo().iso });
      }
      case "kula_now":
        return text(nowInfo(a.timezone));
      case "kula_search":
        return text(await mirror.search(a.query, a.limit));
      case "kula_list": {
        const r = await mirror.list(a);
        const now = Date.now();
        if (Array.isArray(r?.files)) r.files = r.files.map((f) => ({ ...f, ago: agoText(f.mtime, now) }));
        return text(r);
      }
      case "kula_read": {
        const r = await mirror.read(a.path, a);
        return r ? text(r.mtime ? { ...r, modifiedAgo: agoText(r.mtime) } : r) : fail(`No file at "${a.path}". Use kula_list or kula_search to find the path.`);
      }
      case "kula_read_many": {
        const paths = Array.isArray(a.paths) ? a.paths.slice(0, 20) : [];
        if (!paths.length) return fail("paths must be a list of 1 to 20 paths.");
        const files = [];
        for (const p of paths) {
          const r = await mirror.read(p, { limit: a.limit || 2e4 });
          files.push(r ? r : { path: p, error: "not found" });
        }
        return text({ files });
      }
      case "kula_grep":
        return text(await mirror.grep(a.pattern, a));
      case "kula_backlinks":
        return text(await mirror.backlinks(a.path, a));
      case "kula_propose_batch":
        return text(await mirror.proposeBatch(a));
      case "kula_diff": {
        const r = await mirror.diff(a.id);
        return r ? text(r) : fail("No such change.");
      }
      case "kula_find_notes":
        return text(await mirror.findNotes(a));
      case "kula_folders":
        return text(await mirror.folders(a));
      case "kula_orphans":
        return text(await mirror.orphans(a));
      case "kula_duplicates":
        return text(await mirror.duplicates(a));
      case "kula_propose_change":
        return text(await mirror.propose(a));
      case "kula_change_status": {
        if (a.id === void 0 || a.id === null) return text(await mirror.recentChanges());
        const r = await mirror.changeStatus(a.id);
        return r ? text(r) : fail("No such change.");
      }
      default:
        return fail(`Unknown tool ${name}.`);
    }
  } catch (e) {
    return fail(String(e?.message || e));
  }
}

// src/mcp.js
var SERVER = { name: "kula", version: "0.1.0" };
var INSTRUCTIONS = "Kula is the user's notes + PDF library (a medical student's vault). This is a read-mostly MIRROR that works even when their laptop is off: it is a copy as of the last push, never the live vault. Search with kula_search, read with kula_read / kula_read_many, find by tag or property with kula_find_notes, and propose edits with kula_propose_change (one change) or kula_propose_batch (several that belong together, all-or-nothing). Proposals are applied only when the owner accepts them in Kula, with undo. Call kula_status first if results look stale; read results carry a warning line when the copy is old. After proposing, check kula_change_status, and use kula_diff to see what a change will do. Do not stack more changes on a change that has not been applied or whose link/status you could not confirm: if a call fails twice, stop and report what is saved and what is not. Before handing notes over, check them with the laptop tools' md_validate when the laptop is available.";
var rpc = (id, result) => ({ jsonrpc: "2.0", id, result });
var rpcErr = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
async function one(msg, mirror) {
  const { id, method, params } = msg || {};
  if (id === void 0) return null;
  switch (method) {
    case "initialize":
      return rpc(id, {
        protocolVersion: params?.protocolVersion || "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
        instructions: `${INSTRUCTIONS} The time now is ${nowInfo().local} UTC (call kula_now for the live clock or another time zone). Files in lists have an "ago" age.`
      });
    case "ping":
      return rpc(id, {});
    case "tools/list":
      return rpc(id, { tools: TOOLS });
    case "tools/call":
      return rpc(id, await callTool(params?.name, params?.arguments, mirror));
    default:
      return rpcErr(id, -32601, `Method not found: ${method}`);
  }
}
async function handleMcp(request, mirror) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "POST" } });
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json(rpcErr(null, -32700, "Parse error"), { status: 400 });
  }
  const batch = Array.isArray(body);
  const out = (await Promise.all((batch ? body : [body]).map((m) => one(m, mirror)))).filter(Boolean);
  if (!out.length) return new Response(null, { status: 202 });
  return Response.json(batch ? out : out[0]);
}

// src/mirror.js
import { DurableObject } from "cloudflare:workers";

// src/crypto.js
var enc = new TextEncoder();
var dec = new TextDecoder();
var b64 = {
  toBytes(s) {
    const bin = atob(s);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  },
  fromBytes(u) {
    let s = "";
    for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
    return btoa(s);
  }
};
var keyCache = /* @__PURE__ */ new Map();
async function aesKey(b64key) {
  if (!b64key) throw new Error("This Worker has no CONTENT_KEY yet. Finish setup in Kula (Settings > Reach from anywhere).");
  let k = keyCache.get("a" + b64key);
  if (!k) {
    k = await crypto.subtle.importKey("raw", b64.toBytes(b64key), "AES-GCM", false, ["decrypt"]);
    keyCache.set("a" + b64key, k);
  }
  return k;
}
async function hmacKey(b64key) {
  if (!b64key) throw new Error("This Worker has no SEARCH_KEY yet. Finish setup in Kula (Settings > Reach from anywhere).");
  let k = keyCache.get("h" + b64key);
  if (!k) {
    k = await crypto.subtle.importKey("raw", b64.toBytes(b64key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    keyCache.set("h" + b64key, k);
  }
  return k;
}
async function open(contentKey, sealed, aad) {
  const u = sealed instanceof Uint8Array ? sealed : new Uint8Array(sealed);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.subarray(0, 12), additionalData: enc.encode(aad) }, await aesKey(contentKey), u.subarray(12));
  return dec.decode(pt);
}
async function hmacHex(searchKey, msg, bytes = 8) {
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(searchKey), enc.encode(msg)));
  return [...sig.subarray(0, bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// src/tokenize.js
function stem(w) {
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 4 && /(ss|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) return w.slice(0, -1);
  return w;
}
function tokenize(text2) {
  const norm = String(text2 ?? "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
  const out = /* @__PURE__ */ new Set();
  for (const w of norm.match(/[\p{L}\p{N}]+/gu) || []) {
    if (w.length >= 2 && w.length <= 40) out.add(stem(w));
  }
  return [...out];
}
var normPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
var PROTECTED_DIRS = /* @__PURE__ */ new Set(["agent", "rules", "_quarantine"]);
function isProtectedPath(p) {
  return normPath(p).split("/").some((seg) => seg.startsWith(".") || PROTECTED_DIRS.has(seg.toLowerCase()));
}

// src/lockout.js
var MAX_FAILS = 5;
var WINDOW_MS = 15 * 60 * 1e3;
function evaluate(fails, now) {
  const recent = (fails || []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_FAILS) return { locked: true, retryInMs: Math.max(0, WINDOW_MS - (now - Math.max(...recent))) };
  return { locked: false, retryInMs: 0 };
}
function record(fails, now) {
  return [...(fails || []).filter((t) => now - t < WINDOW_MS), now].slice(-20);
}

// src/excluded.js
var HASH = /^[a-f0-9]{16}$/;
var cleanHashes = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((h) => HASH.test(h)))];
function splitRecords(records, excludedHashes) {
  const ex = new Set(excludedHashes);
  const keep = [], refused = [];
  for (const r of records || []) ((r.dirs || []).some((d) => ex.has(d)) ? refused : keep).push(r);
  return { keep, refused };
}
var proposalBlocked = (topHash, excludedHashes) => excludedHashes.includes(topHash);

// src/budget.js
var DAILY_ROWS = 7e4;
var PURGE_EXTRA = 15e3;
var dayKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
var indexPad = (r) => 4 + Math.ceil((String(r.toks || "").length + String(r.ptoks || "").length) / 4e3);
var recordCost = (r, isNew) => (isNew ? 4 + 3 * (r.dirs || []).length : 3) + indexPad(r);

// src/mirror.js
var GREP_SCAN_MAX = 1500;
var KulaMirror = class extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS files (
        rid INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL,
        mtime INTEGER NOT NULL, size INTEGER NOT NULL, hash TEXT NOT NULL, truncated INTEGER NOT NULL DEFAULT 0,
        enc_path BLOB NOT NULL, enc_body BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS dirkeys (h TEXT NOT NULL, rid INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS dirkeys_h ON dirkeys(h);
      CREATE INDEX IF NOT EXISTS dirkeys_rid ON dirkeys(rid);
      CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(body_toks, path_toks, tokenize='unicode61');
      CREATE TABLE IF NOT EXISTS pending (
        id INTEGER PRIMARY KEY AUTOINCREMENT, op TEXT NOT NULL, created INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', result TEXT, enc BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
    `);
    try {
      this.sql.exec("ALTER TABLE pending ADD COLUMN idem TEXT");
    } catch {
    }
    try {
      this.sql.exec("ALTER TABLE pending ADD COLUMN grp TEXT");
    } catch {
    }
  }
  // ---- Kula pushes sealed records ---------------------------------------------------------
  /**
   * records: [{id, kind, mtime, size, hash, truncated, encPath(b64), encBody(b64), toks, ptoks, dirs[]}]
   * Stops at the daily write budget; what didn't fit comes back in `deferred` / `deferredRemove` for a later run.
   */
  upsert(records = [], removeIds = [], { partial = false } = {}) {
    let up = 0, same = 0, del = 0;
    const deferred = [], deferredRemove = [];
    const w = this.#writes(), before = w.used, budget = this.#budget();
    const { keep, refused } = splitRecords(records, this.excludedHashes());
    for (const r of keep) {
      const cur = this.sql.exec("SELECT rid, hash FROM files WHERE id = ?", r.id).toArray()[0];
      if (cur && cur.hash === r.hash) {
        same++;
        continue;
      }
      if (w.used + recordCost(r, !cur) > budget) {
        deferred.push(r.id);
        continue;
      }
      const encPath = b64.toBytes(r.encPath), encBody = b64.toBytes(r.encBody);
      const dirs = r.dirs || [], toks = String(r.toks || ""), ptoks = String(r.ptoks || "");
      let rid, newDirs = true, newWords = true;
      if (cur) {
        rid = cur.rid;
        newDirs = this.sql.exec("SELECT COUNT(*) n FROM dirkeys WHERE rid = ?", rid).toArray()[0].n !== dirs.length;
        const idx = this.sql.exec("SELECT body_toks, path_toks FROM fts WHERE rowid = ?", rid).toArray()[0];
        newWords = !idx || idx.body_toks !== toks || idx.path_toks !== ptoks;
        if (newWords && idx) this.#write("DELETE FROM fts WHERE rowid = ?", rid);
        if (newDirs) this.#write("DELETE FROM dirkeys WHERE rid = ?", rid);
        this.#write(
          "UPDATE files SET kind=?, mtime=?, size=?, hash=?, truncated=?, enc_path=?, enc_body=? WHERE rid=?",
          r.kind === "pdf" ? "pdf" : "md",
          Math.round(Number(r.mtime) || 0),
          Math.round(Number(r.size) || 0),
          r.hash,
          r.truncated ? 1 : 0,
          encPath,
          encBody,
          rid
        );
      } else {
        rid = this.#write(
          "INSERT INTO files(id,kind,mtime,size,hash,truncated,enc_path,enc_body) VALUES(?,?,?,?,?,?,?,?) RETURNING rid",
          r.id,
          r.kind === "pdf" ? "pdf" : "md",
          Math.round(Number(r.mtime) || 0),
          Math.round(Number(r.size) || 0),
          r.hash,
          r.truncated ? 1 : 0,
          encPath,
          encBody
        )[0].rid;
      }
      if (newWords) {
        this.#write("INSERT INTO fts(rowid, body_toks, path_toks) VALUES(?,?,?)", rid, toks, ptoks);
        w.used += indexPad(r);
      }
      if (newDirs) for (const h of dirs) this.#write("INSERT INTO dirkeys(h, rid) VALUES(?,?)", h, rid);
      up++;
    }
    for (const id of removeIds) {
      const row = this.sql.exec("SELECT rid FROM files WHERE id = ?", id).toArray()[0];
      if (!row) continue;
      if (w.used >= budget) {
        deferredRemove.push(id);
        continue;
      }
      this.#drop(row.rid);
      del++;
    }
    const last = Number(this.sql.exec("SELECT v FROM meta WHERE k='lastPush'").toArray()[0]?.v) || 0;
    if (!partial && Date.now() - last > 6e4) this.#write("INSERT INTO meta(k,v) VALUES('lastPush', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", String(Date.now()));
    this.#saveWrites(before);
    return { upserted: up, unchanged: same, removed: del, refused: refused.length, deferred, deferredRemove, writes: { day: w.day, used: w.used, budget } };
  }
  // ---- daily write budget (see budget.js) ----------------------------------------------------
  #w = null;
  #budget() {
    return Number(this.env.DAILY_ROW_BUDGET) || DAILY_ROWS;
  }
  /** Today's count, kept in memory and saved once per call so it survives the object being put to sleep. */
  #writes() {
    const day = dayKey();
    if (this.#w?.day === day) return this.#w;
    let v = null;
    try {
      v = JSON.parse(this.sql.exec("SELECT v FROM meta WHERE k='writes'").toArray()[0]?.v ?? "null");
    } catch {
    }
    return this.#w = v?.day === day ? { day, used: Number(v.used) || 0 } : { day, used: 0 };
  }
  #write(q, ...args) {
    const cur = this.sql.exec(q, ...args), rows = cur.toArray();
    this.#writes().used += cur.rowsWritten || 0;
    return rows;
  }
  #saveWrites(before) {
    const w = this.#writes();
    if (w.used === before) return;
    w.used++;
    this.sql.exec("INSERT INTO meta(k,v) VALUES('writes', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", JSON.stringify(w));
  }
  #drop(rid) {
    this.#write("DELETE FROM fts WHERE rowid = ?", rid);
    this.#write("DELETE FROM dirkeys WHERE rid = ?", rid);
    this.#write("DELETE FROM files WHERE rid = ?", rid);
    this.#writes().used += 4;
  }
  // ---- folders kept off the online copy (as keyed hashes; the Worker never sees the names) ----
  excludedHashes() {
    const r = this.sql.exec("SELECT v FROM meta WHERE k='excluded'").toArray()[0];
    try {
      return r ? cleanHashes(JSON.parse(r.v)) : [];
    } catch {
      return [];
    }
  }
  /** Save the list and drop everything already held under those folders. A huge folder can take more than one day; Kula calls this on every run, so it carries on. */
  setExcluded(hashes) {
    const list = cleanHashes(hashes), json2 = JSON.stringify(list);
    const w = this.#writes(), before = w.used, budget = this.#budget() + PURGE_EXTRA;
    if (JSON.stringify(this.excludedHashes()) !== json2) this.#write("INSERT INTO meta(k,v) VALUES('excluded', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", json2);
    let removed = 0, remaining = 0;
    for (const h of list) {
      for (const { rid } of this.sql.exec("SELECT DISTINCT rid FROM dirkeys WHERE h = ?", h).toArray()) {
        if (w.used >= budget) {
          remaining++;
          continue;
        }
        this.#drop(rid);
        removed++;
      }
    }
    this.#saveWrites(before);
    return { excludedFolders: list.length, removed, remaining };
  }
  /** id -> hash of everything held, so Kula sends only what differs. */
  manifest() {
    const out = {};
    for (const r of this.sql.exec("SELECT id, hash FROM files").toArray()) out[r.id] = r.hash;
    return out;
  }
  status() {
    const c = this.sql.exec("SELECT kind, COUNT(*) n, SUM(size) bytes FROM files GROUP BY kind").toArray();
    const get = (k) => c.find((r) => r.kind === k);
    const last = this.sql.exec("SELECT v FROM meta WHERE k='lastPush'").toArray()[0];
    const pend = this.sql.exec("SELECT COUNT(*) n, MIN(created) oldest FROM pending WHERE status='pending'").toArray()[0];
    return {
      notes: get("md")?.n ?? 0,
      pdfs: get("pdf")?.n ?? 0,
      sourceBytes: (get("md")?.bytes ?? 0) + (get("pdf")?.bytes ?? 0),
      storedBytes: this.ctx.storage.sql.databaseSize,
      lastPush: last ? Number(last.v) : null,
      pendingChanges: pend.n,
      oldestPending: pend.n ? pend.oldest : null,
      excludedFolders: this.excludedHashes().length,
      writesToday: this.#writes().used,
      writeBudget: this.#budget()
    };
  }
  // ---- reading (Claude, via the MCP tools) ---------------------------------------------------
  async #rowPath(row) {
    return open(this.env.CONTENT_KEY, row.enc_path, `p:${row.id}`);
  }
  async #rowBody(row) {
    return open(this.env.CONTENT_KEY, row.enc_body, `b:${row.id}`);
  }
  async #qtoks(text2) {
    return Promise.all(tokenize(text2).map((t) => hmacHex(this.env.SEARCH_KEY, "w:" + t)));
  }
  async list({ folder = "", query = "", kind = "", since = 0, offset = 0, limit = 50 } = {}) {
    const lim = Math.min(Math.max(Number(limit) || 50, 1), 500);
    const off = Math.max(Number(offset) || 0, 0);
    const where = [], args = [];
    let from = "files f";
    if (query) {
      const q = await this.#qtoks(query);
      if (!q.length) return { total: 0, returned: 0, hasMore: false, files: [] };
      from = "fts JOIN files f ON f.rid = fts.rowid";
      where.push("fts MATCH ?");
      args.push("path_toks : (" + q.map((h) => `"${h}"`).join(" AND ") + ")");
    }
    if (folder) {
      const h = await hmacHex(this.env.SEARCH_KEY, "d:" + normPath(folder).toLowerCase().replace(/\/+$/, ""));
      where.push("f.rid IN (SELECT rid FROM dirkeys WHERE h = ?)");
      args.push(h);
    }
    if (kind) {
      where.push("f.kind = ?");
      args.push(kind);
    }
    if (Number(since) > 0) {
      where.push("f.mtime > ?");
      args.push(Number(since));
    }
    const W = where.length ? "WHERE " + where.join(" AND ") : "";
    const total = this.sql.exec(`SELECT COUNT(*) n FROM ${from} ${W}`, ...args).toArray()[0].n;
    const rows = this.sql.exec(
      `SELECT f.id, f.kind, f.mtime, f.size, f.enc_path FROM ${from} ${W} ORDER BY f.mtime DESC LIMIT ${lim} OFFSET ${off}`,
      ...args
    ).toArray();
    const files = await Promise.all(rows.map(async (r) => ({ path: await this.#rowPath(r), kind: r.kind, mtime: r.mtime, size: r.size })));
    const out = { total, returned: files.length, hasMore: off + files.length < total, files };
    if (!total && folder) out.hint = `No files under "${folder}". Folder paths are relative to the vault root (e.g. "Medical School/Topics/Microbiology"), written with / or \\, and the folder may be kept off the online copy or newer than the last push (see kula_status).`;
    return out;
  }
  async #byPath(path) {
    const id = await hmacHex(this.env.SEARCH_KEY, "f:" + normPath(path).toLowerCase(), 16);
    return this.sql.exec("SELECT * FROM files WHERE id = ?", id).toArray()[0] || null;
  }
  async read(path, { offset = 0, limit = 6e4, outline: wantOutline = false, pages = "" } = {}) {
    const row = await this.#byPath(path);
    if (!row) return null;
    const body = await this.#rowBody(row);
    if (pages) {
      const sl = pagesSlice(body, pages);
      if (!sl) throw new Error('pages must look like "3", "3-5" or "1-3, 7".');
      return { path: await this.#rowPath(row), kind: row.kind, mtime: row.mtime, size: row.size, mirrorTruncated: !!row.truncated, ...sl };
    }
    if (wantOutline) {
      return {
        path: await this.#rowPath(row),
        kind: row.kind,
        mtime: row.mtime,
        size: row.size,
        mirrorTruncated: !!row.truncated,
        totalChars: body.length,
        frontmatter: frontmatter(body),
        headings: outline(body)
      };
    }
    const start = Math.max(0, Number(offset) || 0);
    const end = start + Math.min(Math.max(Number(limit) || 6e4, 1), 2e5);
    return {
      path: await this.#rowPath(row),
      kind: row.kind,
      mtime: row.mtime,
      size: row.size,
      mirrorTruncated: !!row.truncated,
      totalChars: body.length,
      offset: start,
      nextOffset: end < body.length ? end : null,
      text: body.slice(start, end)
    };
  }
  async search(query, limit = 15) {
    const words = tokenize(query);
    if (!words.length) return [];
    const q = await Promise.all(words.map((t) => hmacHex(this.env.SEARCH_KEY, "w:" + t)));
    const lim = Math.min(Math.max(Number(limit) || 15, 1), 50);
    const run2 = (joiner) => this.sql.exec(
      `SELECT f.* FROM fts JOIN files f ON f.rid = fts.rowid WHERE fts MATCH ? ORDER BY bm25(fts, 1.0, 4.0) LIMIT ${lim}`,
      q.map((h) => `"${h}"`).join(joiner)
    ).toArray();
    let rows = run2(" AND ");
    if (!rows.length && q.length >= 3) rows = run2(" OR ");
    const raw = String(query).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    return Promise.all(rows.map(async (r) => {
      const body = await this.#rowBody(r);
      const low = body.toLowerCase();
      let at = -1;
      for (const w of raw) {
        const i = low.indexOf(w);
        if (i >= 0 && (at < 0 || i < at)) at = i;
      }
      const s = Math.max(0, at < 0 ? 0 : at - 80);
      return { path: await this.#rowPath(r), kind: r.kind, mtime: r.mtime, ...r.kind === "pdf" ? { page: pageOf(body, at < 0 ? 0 : at) } : {}, snippet: (s ? "\u2026" : "") + body.slice(s, s + 220).replace(/\s+/g, " ") + (s + 220 < body.length ? "\u2026" : "") };
    }));
  }
  async grep(pattern, { folder = "", limit = 30 } = {}) {
    let re;
    try {
      re = new RegExp(pattern, "i");
    } catch {
      throw new Error("Invalid regular expression.");
    }
    const lim = Math.min(Math.max(Number(limit) || 30, 1), 100);
    let rows, totalNotes;
    if (folder) {
      const h = await hmacHex(this.env.SEARCH_KEY, "d:" + normPath(folder).toLowerCase().replace(/\/+$/, ""));
      totalNotes = this.sql.exec("SELECT COUNT(*) n FROM files WHERE kind='md' AND rid IN (SELECT rid FROM dirkeys WHERE h = ?)", h).toArray()[0].n;
      rows = this.sql.exec(`SELECT * FROM files WHERE kind='md' AND rid IN (SELECT rid FROM dirkeys WHERE h = ?) ORDER BY mtime DESC LIMIT ${GREP_SCAN_MAX}`, h).toArray();
    } else {
      totalNotes = this.sql.exec("SELECT COUNT(*) n FROM files WHERE kind='md'").toArray()[0].n;
      rows = this.sql.exec(`SELECT * FROM files WHERE kind='md' ORDER BY mtime DESC LIMIT ${GREP_SCAN_MAX}`).toArray();
    }
    const out = [];
    let scanned = 0, stoppedEarly = false;
    for (const r of rows) {
      scanned++;
      const lines = (await this.#rowBody(r)).split("\n");
      const p = await this.#rowPath(r);
      for (let i = 0; i < lines.length && out.length < lim; i++) if (re.test(lines[i])) out.push({ path: p, line: i + 1, text: lines[i].slice(0, 300).replace(/\r$/, "") });
      if (out.length >= lim) {
        stoppedEarly = true;
        break;
      }
    }
    const fullyScanned = !stoppedEarly && scanned >= totalNotes;
    return {
      matches: out,
      scannedNotes: scanned,
      notesInScope: totalNotes,
      fullyScanned,
      note: stoppedEarly ? `Stopped at the ${lim}-match limit; raise limit or narrow the pattern to see more.` : !fullyScanned ? `Only the ${scanned} newest of ${totalNotes} notes were searched; pass folder to narrow, or use kula_search.` : void 0
    };
  }
  /** Notes that link to `target`. Also finds links through the note's `aliases`; `heading` keeps only links to that heading. */
  async backlinks(target, { heading = "" } = {}) {
    const base = normPath(target).split("/").pop().replace(/\.md$/i, "");
    const names = [base];
    const self = await this.#byPath(normPath(target).replace(/\.md$/i, "") + ".md");
    if (self) names.push(...frontmatterFull(await this.#rowBody(self)).aliases);
    const rows = this.sql.exec("SELECT * FROM files WHERE kind='md' ORDER BY mtime DESC LIMIT " + GREP_SCAN_MAX).toArray();
    const total = this.sql.exec("SELECT COUNT(*) n FROM files WHERE kind='md'").toArray()[0].n;
    const esc2 = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const alt = names.map(esc2).join("|");
    const hd = heading ? esc2(String(heading).replace(/^#+\s*/, "").trim()) : "";
    const wiki = new RegExp(`\\[\\[(?:[^\\]|#]*/)?(?:${alt})(?:\\.md)?${hd ? `#${hd}(?:\\||\\]\\])` : `(?:#[^\\]|]*)?(?:\\|[^\\]]*)?\\]\\]`}`, "i");
    const md = new RegExp(`\\]\\([^)]*(?:${alt})(?:\\.md)?${hd ? `#${hd.replace(/\\ /g, "[-_ ]")}` : "[^)]*"}\\)`, "i");
    const out = [];
    for (const r of rows) {
      const p = await this.#rowPath(r);
      if (p.replace(/\.md$/i, "").split("/").pop() === base) continue;
      const body = await this.#rowBody(r);
      if (wiki.test(body) || md.test(body)) out.push({ path: p });
    }
    return { backlinks: out, searchedNotes: rows.length, totalNotes: total, fullySearched: rows.length >= total, matchedNames: names, ...heading ? { heading } : {} };
  }
  // ---- finding notes by property / tag, folder overview, orphans, duplicates -----------------
  async #mdRows(folder) {
    if (folder) {
      const h = await hmacHex(this.env.SEARCH_KEY, "d:" + normPath(folder).toLowerCase().replace(/\/+$/, ""));
      return {
        rows: this.sql.exec(`SELECT * FROM files WHERE kind='md' AND rid IN (SELECT rid FROM dirkeys WHERE h = ?) ORDER BY mtime DESC LIMIT ${GREP_SCAN_MAX}`, h).toArray(),
        total: this.sql.exec("SELECT COUNT(*) n FROM files WHERE kind='md' AND rid IN (SELECT rid FROM dirkeys WHERE h = ?)", h).toArray()[0].n
      };
    }
    return { rows: this.sql.exec(`SELECT * FROM files WHERE kind='md' ORDER BY mtime DESC LIMIT ${GREP_SCAN_MAX}`).toArray(), total: this.sql.exec("SELECT COUNT(*) n FROM files WHERE kind='md'").toArray()[0].n };
  }
  /** Notes with a tag (frontmatter or inline #tag) and/or a front matter property (optionally with a value). */
  async findNotes({ tag = "", property = "", value = "", folder = "", limit = 50 } = {}) {
    if (!tag && !property) throw new Error("Give a tag (e.g. exam/6) or a property (e.g. status, with an optional value).");
    const lim = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const { rows, total } = await this.#mdRows(folder);
    const out = [];
    let scanned = 0;
    for (const r of rows) {
      scanned++;
      const body = await this.#rowBody(r);
      if (tag && !hasTag(body, tag)) continue;
      if (property && !hasProperty(body, property, value)) continue;
      out.push({ path: await this.#rowPath(r), mtime: r.mtime });
      if (out.length >= lim) break;
    }
    return { notes: out, scannedNotes: scanned, notesInScope: total, fullyScanned: scanned >= total && out.length < lim };
  }
  /** Counts by sub-folder (and the files directly in it), so what exists can be checked without listing hundreds of paths. */
  async folders({ folder = "" } = {}) {
    const rows = this.sql.exec("SELECT kind, mtime, enc_path, id FROM files").toArray();
    const paths = await Promise.all(rows.map(async (r) => ({ path: await this.#rowPath(r), kind: r.kind, mtime: r.mtime })));
    return folderCounts(paths, folder);
  }
  /** Notes nothing links to: new notes that no hub or Journey picked up. */
  async orphans({ folder = "", limit = 100 } = {}) {
    const lim = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const all = this.sql.exec("SELECT * FROM files WHERE kind='md' ORDER BY mtime DESC LIMIT " + GREP_SCAN_MAX).toArray();
    const total = this.sql.exec("SELECT COUNT(*) n FROM files WHERE kind='md'").toArray()[0].n;
    const targeted = /* @__PURE__ */ new Set();
    const info = [];
    for (const r of all) {
      const body = await this.#rowBody(r);
      for (const t of linkTargets(body)) targeted.add(t);
      info.push({ r, aliases: frontmatterFull(body).aliases });
    }
    const pre = normPath(folder).toLowerCase().replace(/\/+$/, "");
    const out = [];
    for (const { r, aliases } of info) {
      const p = await this.#rowPath(r);
      if (/^(_quarantine|_backups|agent|rules)\//i.test(p)) continue;
      if (pre && !p.toLowerCase().startsWith(pre + "/")) continue;
      const base = p.split("/").pop().replace(/\.md$/i, "").toLowerCase();
      if (targeted.has(base) || aliases.some((a) => targeted.has(a.toLowerCase()))) continue;
      out.push({ path: p, mtime: r.mtime });
      if (out.length >= lim) break;
    }
    return { orphans: out, searchedNotes: all.length, totalNotes: total, fullySearched: all.length >= total, note: "Links are matched by note name, so a note counts as linked if any note links to its name or an alias." };
  }
  /** Notes that share a title once punctuation and case are ignored (the em-dash duplicate, `_duplicates` copies). */
  async duplicates({ limit = 100 } = {}) {
    const rows = this.sql.exec("SELECT kind, mtime, enc_path, id FROM files").toArray();
    const groups = /* @__PURE__ */ new Map();
    for (const r of rows) {
      const p = await this.#rowPath(r);
      const key = r.kind + ":" + normTitle(p);
      if (!normTitle(p)) continue;
      (groups.get(key) || groups.set(key, []).get(key)).push({ path: p, mtime: r.mtime });
    }
    const dupes = [...groups.entries()].filter(([, v]) => v.length > 1).map(([k, v]) => ({ title: k.slice(k.indexOf(":") + 1), kind: k.slice(0, k.indexOf(":")), paths: v.sort((a, b) => b.mtime - a.mtime) }));
    const inDuplicateFolders = [];
    for (const g of groups.values()) for (const f of g) if (/(^|\/)_?duplicates?(\/|$)/i.test(f.path) && inDuplicateFolders.length < 100) inDuplicateFolders.push(f.path);
    return { groups: dupes.slice(0, Math.min(Math.max(Number(limit) || 100, 1), 500)), totalGroups: dupes.length, inDuplicateFolders };
  }
  /** What a waiting change would do, set against the note as the mirror holds it. */
  async diff(id) {
    const row = this.sql.exec("SELECT id, op, status, enc FROM pending WHERE id = ?", Number(id)).toArray()[0];
    if (!row) return null;
    const it = JSON.parse(await open(this.env.CONTENT_KEY, row.enc, `q:${row.id}`));
    const cur = await this.#byPath(it.path);
    const body = cur ? await this.#rowBody(cur) : null;
    const base = { id: row.id, op: row.op, status: row.status, path: it.path, noteExists: !!cur, note: it.note, mirrorMtime: cur?.mtime ?? null };
    if (row.op === "create") return { ...base, problem: cur ? "a note already exists here, so this would be rejected" : void 0, adds: it.content };
    if (!cur) return { ...base, problem: "the mirror has no note at this path (it may be newer than the last push)" };
    if (row.op === "append") return { ...base, endOfNoteNow: body.slice(-400), adds: it.content };
    if (row.op === "replace_section") {
      const before = sectionOf(body, it.heading);
      return { ...base, heading: it.heading, problem: before === null ? `heading "${it.heading}" not found, so this would be rejected` : void 0, before: before ?? void 0, after: it.content };
    }
    if (row.op === "delete") return { ...base, effect: "moves the note to _Quarantine (not erased)" };
    if (row.op === "move") return { ...base, to: it.to, effect: "moves/renames the note and rewrites [[links]] to it" };
    return base;
  }
  // ---- sign-in attempt limit (one owner, so one counter) -------------------------------------
  _fails() {
    const r = this.sql.exec("SELECT v FROM meta WHERE k='login_fails'").toArray()[0];
    try {
      return r ? JSON.parse(r.v) : [];
    } catch {
      return [];
    }
  }
  loginLocked() {
    return evaluate(this._fails(), Date.now());
  }
  loginFailed() {
    this.sql.exec("INSERT INTO meta(k,v) VALUES('login_fails',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", JSON.stringify(record(this._fails(), Date.now())));
    return this.loginLocked();
  }
  loginOk() {
    this.sql.exec("DELETE FROM meta WHERE k='login_fails'");
    return true;
  }
  // ---- changes Claude proposes; Kula applies them -----------------------------------------
  /** Check one proposed change and work out its dedupe key. Throws a plain-words error for anything not allowed. */
  async #prepare({ op, path, content, heading, note, to }) {
    if (!["append", "replace_section", "create", "delete", "move"].includes(op)) throw new Error("op must be append, replace_section, create, delete or move.");
    const p = normPath(path);
    if (!p || p.includes("..") || !/\.md$/i.test(p)) throw new Error("path must be a relative .md path.");
    if (isProtectedPath(p)) throw new Error("that note is part of Kula's own settings, so it can't be changed from here.");
    const top = p.split("/")[0].toLowerCase();
    if (p.includes("/") && proposalBlocked(await hmacHex(this.env.SEARCH_KEY, "d:" + top), this.excludedHashes())) throw new Error("that folder is kept off the online copy, so it can't be changed from here.");
    const noBody = op === "delete" || op === "move";
    let toPath = null;
    if (op === "move") {
      toPath = normPath(to);
      if (!toPath || toPath.includes("..") || !/\.md$/i.test(toPath)) throw new Error("move needs `to`: a relative .md path.");
      if (isProtectedPath(toPath)) throw new Error("the new location is part of Kula's own settings, so it can't be used from here.");
      if (toPath.includes("/") && proposalBlocked(await hmacHex(this.env.SEARCH_KEY, "d:" + toPath.split("/")[0].toLowerCase()), this.excludedHashes())) throw new Error("the new folder is kept off the online copy.");
    }
    if (noBody) content = content ?? "";
    else if (typeof content !== "string" || !content.length || content.length > 2e5) throw new Error("content is required (max 200k chars).");
    if (op === "replace_section" && !heading) throw new Error("replace_section needs a heading.");
    const idem = await hmacHex(this.env.SEARCH_KEY, `i:${op}\0${p.toLowerCase()}\0${heading ?? ""}\0${toPath ?? ""}\0${content}`, 16);
    return { op, p, content, heading: heading ?? null, note: note ?? null, toPath, idem };
  }
  async #insert(c, grp = null) {
    const rid = this.sql.exec("INSERT INTO pending(op, created, idem, grp, enc) VALUES(?,?,?,?,x'') RETURNING id", c.op, Date.now(), c.idem, grp).toArray()[0].id;
    const sealed = await seal(this.env.CONTENT_KEY, JSON.stringify({ path: c.p, content: c.content, heading: c.heading, note: c.note, ...c.toPath ? { to: c.toPath } : {} }), `q:${rid}`);
    this.sql.exec("UPDATE pending SET enc = ? WHERE id = ?", sealed, rid);
    return rid;
  }
  async propose(args) {
    const c = await this.#prepare(args);
    const dup = this.sql.exec("SELECT id, status FROM pending WHERE idem = ? AND grp IS NULL AND (status='pending' OR created > ?) ORDER BY id DESC LIMIT 1", c.idem, Date.now() - 36e5).toArray()[0];
    if (dup) return { id: dup.id, status: dup.status, duplicate: true };
    return { id: await this.#insert(c), status: "pending" };
  }
  /**
   * Several changes that belong together (a note, its question set, a hub link). All are checked first: if any is
   * refused, nothing is queued. Kula applies the group all-or-nothing, and Undo reverses it.
   */
  async proposeBatch({ changes, note }) {
    if (!Array.isArray(changes) || changes.length < 1 || changes.length > 15) throw new Error("changes must be a list of 1 to 15 changes.");
    const prepared = [];
    for (let i = 0; i < changes.length; i++) {
      try {
        prepared.push(await this.#prepare({ note, ...changes[i] }));
      } catch (e) {
        throw new Error(`change ${i + 1} (${changes[i]?.path ?? "?"}): ${e.message} Nothing was queued.`);
      }
    }
    const grp = "g" + await hmacHex(this.env.SEARCH_KEY, "g:" + prepared.map((c) => c.idem).join(","), 8);
    const dup = this.sql.exec("SELECT id, status FROM pending WHERE grp = ? AND (status='pending' OR created > ?) ORDER BY id", grp, Date.now() - 36e5).toArray();
    if (dup.length) return { group: grp, ids: dup.map((d) => d.id), status: dup[0].status, duplicate: true };
    const ids = [];
    for (const c of prepared) ids.push(await this.#insert(c, grp));
    return { group: grp, ids, status: "pending", count: ids.length };
  }
  async pending() {
    const rows = this.sql.exec("SELECT id, op, created, grp, enc FROM pending WHERE status='pending' ORDER BY id").toArray();
    return Promise.all(rows.map(async (r) => ({ id: r.id, op: r.op, created: r.created, ...r.grp ? { group: r.grp } : {}, ...JSON.parse(await open(this.env.CONTENT_KEY, r.enc, `q:${r.id}`)) })));
  }
  ack(id, status, result) {
    if (!["applied", "rejected"].includes(status)) throw new Error("bad status");
    this.sql.exec("UPDATE pending SET status=?, result=? WHERE id=?", status, result ? String(result).slice(0, 500) : null, Number(id));
    return { ok: true };
  }
  /** The 30 newest proposals, so a session can see what is waiting without remembering ids. */
  async recentChanges() {
    const rows = this.sql.exec("SELECT id, op, created, status, result, grp, enc FROM pending ORDER BY id DESC LIMIT 30").toArray();
    return Promise.all(rows.map(async (r) => {
      let path = null;
      try {
        path = JSON.parse(await open(this.env.CONTENT_KEY, r.enc, `q:${r.id}`)).path;
      } catch {
      }
      return { id: r.id, op: r.op, path, status: r.status, result: r.result, created: r.created, ...r.grp ? { group: r.grp } : {} };
    }));
  }
  changeStatus(id) {
    return this.sql.exec("SELECT id, op, status, result FROM pending WHERE id = ?", Number(id)).toArray()[0] ?? null;
  }
};
async function seal(contentKey, text2, aad) {
  const key = await crypto.subtle.importKey("raw", b64.toBytes(contentKey), "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(aad) }, key, new TextEncoder().encode(text2)));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}

// src/index.js
var mirrorStub = (env) => env.MIRROR.get(env.MIRROR.idFromName("main"));
var json = (status, body) => Response.json(body, { status });
function safeEqual(a, b) {
  const enc2 = new TextEncoder();
  const x = enc2.encode(String(a)), y = enc2.encode(String(b));
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}
function ingestAuthorized(request, env) {
  const m = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") || "");
  return !!(env.INGEST_TOKEN && m && safeEqual(m[1], env.INGEST_TOKEN));
}
var BLOB_ID = /^[a-f0-9]{16,80}(\.[0-9]{1,6})?$/;
async function ingest(request, env, url) {
  if (!ingestAuthorized(request, env)) return json(401, { error: "unauthorized" });
  const m = mirrorStub(env);
  const route = url.pathname.replace(/^\/ingest\/?/, "");
  const method = request.method;
  if (route === "manifest" && method === "GET") return json(200, await m.manifest());
  if (route === "status" && method === "GET") {
    const s = await m.status();
    return json(200, { ...s, partialPush: true, keysSet: !!(env.CONTENT_KEY && env.SEARCH_KEY), filesBucket: !!env.FILES });
  }
  if (route === "files" && method === "POST") {
    const { records = [], remove = [], partial = false } = await request.json();
    if (records.length > 20) return json(413, { error: "max 20 records per request" });
    return json(200, await m.upsert(records, remove, { partial: partial === true }));
  }
  if (route === "excluded" && method === "PUT") {
    const { hashes = [] } = await request.json();
    return json(200, await m.setExcluded(hashes));
  }
  if (route === "pending" && method === "GET") return json(200, await m.pending());
  if (route === "pending/ack" && method === "POST") {
    const { id, status, result } = await request.json();
    return json(200, await m.ack(id, status, result));
  }
  if (!env.FILES) return json(501, { error: "file storage (R2) is not enabled on this Worker" });
  if (route.startsWith("blob/")) {
    const id = route.slice(5);
    if (!BLOB_ID.test(id)) return json(400, { error: "bad blob id" });
    const key = "b/" + id;
    if (method === "PUT") {
      const len = Number(request.headers.get("content-length") || 0);
      if (!len || len > 90 * 1024 * 1024) return json(413, { error: "chunk must be 1 byte to 90 MB with a Content-Length" });
      await env.FILES.put(key, request.body);
      return json(200, { ok: true });
    }
    if (method === "GET") {
      const o = await env.FILES.get(key);
      return o ? new Response(o.body, { headers: { "content-type": "application/octet-stream", "content-length": String(o.size) } }) : json(404, { error: "missing" });
    }
    if (method === "HEAD") {
      const o = await env.FILES.head(key);
      return new Response(null, { status: o ? 200 : 404, headers: o ? { "content-length": String(o.size) } : {} });
    }
  }
  if (route === "blob-delete" && method === "POST") {
    const { ids = [] } = await request.json();
    const keys = ids.filter((i) => BLOB_ID.test(i)).slice(0, 1e3).map((i) => "b/" + i);
    if (keys.length) await env.FILES.delete(keys);
    return json(200, { deleted: keys.length });
  }
  if (route === "manifest-file") {
    if (method === "GET") {
      const o = await env.FILES.get("m/manifest");
      return o ? new Response(o.body, { headers: { "content-type": "application/octet-stream" } }) : json(404, { error: "no manifest" });
    }
    if (method === "PUT") {
      const prev = await env.FILES.get("m/manifest");
      if (prev) await env.FILES.put("m/manifest.prev", prev.body);
      await env.FILES.put("m/manifest", request.body);
      return json(200, { ok: true });
    }
  }
  if (route === "usage" && method === "GET") {
    let bytes = 0, objects = 0, cursor;
    for (let page2 = 0; page2 < 20; page2++) {
      const l = await env.FILES.list({ prefix: "b/", cursor, limit: 1e3 });
      for (const o of l.objects) {
        bytes += o.size;
        objects++;
      }
      if (!l.truncated) break;
      cursor = l.cursor;
    }
    return json(200, { files: { objects, bytes } });
  }
  return json(404, { error: "not-found" });
}
var apiHandler = {
  async fetch(request, env) {
    return handleMcp(request, mirrorStub(env));
  }
};
var page = (body, status = 200) => new Response(
  `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>Kula</title>
<style>body{font:16px system-ui;background:#f6f1e7;color:#2a2622;display:grid;place-items:center;min-height:100vh;margin:0}
main{background:#fff;padding:28px;border-radius:18px;max-width:340px;box-shadow:0 8px 30px #0002}
h1{font-size:20px;margin:0 0 6px}p{margin:0 0 14px;color:#6b6258;font-size:14px}
input,button{font:inherit;width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #d8cfc0}
button{background:#c2562f;color:#fff;border:0;margin-top:10px;cursor:pointer}</style><main>${body}</main>`,
  { status, headers: { "content-type": "text/html; charset=utf-8" } }
);
var esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
var defaultHandler = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return json(200, { ok: true, role: "kula-mcp", mcp: "/mcp" });
    if (url.pathname === "/.well-known/oauth-protected-resource" || url.pathname === "/.well-known/oauth-protected-resource/mcp") {
      return json(200, {
        resource: `${url.origin}/mcp`,
        authorization_servers: [url.origin]
      });
    }
    if (url.pathname.startsWith("/ingest")) return ingest(request, env, url);
    if (url.pathname === "/authorize") {
      let oauthReq;
      try {
        oauthReq = await env.OAUTH_PROVIDER.parseAuthRequest(request);
      } catch {
        return page("<h1>Bad request</h1>", 400);
      }
      const client = await env.OAUTH_PROVIDER.lookupClient(oauthReq.clientId);
      const state = btoa(JSON.stringify(oauthReq));
      if (request.method === "GET") {
        return page(`<h1>Connect to Kula</h1><p>${esc(client?.clientName || "An app")} wants to read your notes and propose edits.</p>
<form method=post><input type=hidden name=state value="${esc(state)}"><input type=password name=passphrase placeholder="Your Kula passphrase" autofocus required>
<button>Allow</button></form>`);
      }
      const stub = mirrorStub(env);
      const gate = await stub.loginLocked();
      if (gate.locked) return page(`<h1>Too many tries</h1><p>Sign-in is paused. Try again in about ${Math.max(1, Math.ceil(gate.retryInMs / 6e4))} minutes.</p>`, 429);
      const form = await request.formData();
      if (!env.OWNER_PASSPHRASE || !safeEqual(form.get("passphrase") || "", env.OWNER_PASSPHRASE)) {
        await stub.loginFailed();
        return page(`<h1>Wrong passphrase</h1><p>Go back and try again.</p>`, 401);
      }
      await stub.loginOk();
      const req = JSON.parse(atob(String(form.get("state"))));
      const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
        request: req,
        userId: "owner",
        metadata: { label: "Kula owner" },
        scope: req.scope,
        props: { userId: "owner" }
      });
      return Response.redirect(redirectTo, 302);
    }
    return json(404, { error: "not-found" });
  }
};
var index_default = new oauth_provider_default({
  apiRoute: "/mcp",
  apiHandler,
  defaultHandler,
  authorizeEndpoint: "/authorize",
  tokenEndpoint: "/token",
  clientRegistrationEndpoint: "/register"
});
export {
  KulaMirror,
  index_default as default
};
