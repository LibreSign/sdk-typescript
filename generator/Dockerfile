# SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# OpenAPI Generator built from LibreSign's fork, which adds the
# generateAnyOfAsUnion option of typescript-axios.
# TODO: use the official image once OpenAPITools/openapi-generator#25744 is released.
FROM maven:3-eclipse-temurin-17 AS build
ARG REPOSITORY=https://github.com/LibreSign/openapi-generator.git
ARG COMMIT=9a9a108b9022f06e81ba35aab7f49a95be285dfd
WORKDIR /src
RUN git init -q . \
 && git fetch -q --depth 1 "$REPOSITORY" "$COMMIT" \
 && git checkout -q FETCH_HEAD
RUN mvn -B -q -T 1C package -pl modules/openapi-generator-cli -am \
    -DskipTests -Dmaven.javadoc.skip=true -Dspotless.apply.skip=true -Dspotbugs.skip=true

FROM eclipse-temurin:17-jre
COPY --from=build /src/modules/openapi-generator-cli/target/openapi-generator-cli.jar /opt/openapi-generator-cli.jar
ENTRYPOINT ["java", "-jar", "/opt/openapi-generator-cli.jar"]
