# testbox — the cs-lane in-container test execution image (lane-local, additive).
#
# buildbox + the docker CLI client + the sibling-path shim: converter tests
# spawn sibling containers (chain gates, harness testees) through the host
# docker socket, which must be bind-mounted at runtime:
#   -v //var/run/docker.sock:/var/run/docker.sock
#
# Lane-local by design: the shared buildbox stays untouched for the other
# lanes; if the pattern proves general it can graduate upstream by a
# cross-lane decision in DECISIONS.md, never unilaterally.
#
# Build:  MSYS_NO_PATHCONV=1 docker build -f scripts/testbox/testbox.Dockerfile -t primebrick-cs-testbox:dev scripts/testbox
FROM primebrick-buildbox:dev

# docker CLI — static client binary from the official image, digest-pinned
# exactly like the bun copy in buildbox (27-cli measured against server
# 29.10.2 — client/server minor skew is within the API compat window).
COPY --from=docker:27-cli@sha256:851f91d241214e7c6db86513b270d58776379aacc5eb9c4a87e5b47115e3065c /usr/local/bin/docker /usr/local/bin/docker-real

COPY docker-shim.sh /usr/local/bin/docker
RUN sed -i "s/\r$//" /usr/local/bin/docker && chmod +x /usr/local/bin/docker

# the entrypoint copies the hot read-only input trees onto container-native
# tmpfs at every start — see testbox-entrypoint.sh for the measured why.
COPY testbox-entrypoint.sh /usr/local/bin/testbox-entrypoint.sh
RUN sed -i "s/\r$//" /usr/local/bin/testbox-entrypoint.sh && chmod +x /usr/local/bin/testbox-entrypoint.sh
ENTRYPOINT ["/usr/local/bin/testbox-entrypoint.sh"]
