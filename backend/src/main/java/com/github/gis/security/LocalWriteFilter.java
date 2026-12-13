package com.github.gis.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.gis.api.ApiError;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.web.filter.OncePerRequestFilter;

final class LocalWriteFilter extends OncePerRequestFilter {
  private static final PathPatternRequestMatcher CREATE =
      PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.POST, "/api/v1/osm/points/add");
  private static final PathPatternRequestMatcher DELETE =
      PathPatternRequestMatcher.withDefaults()
          .matcher(HttpMethod.DELETE, "/api/v1/osm/points/{id}");
  private final ObjectMapper mapper;

  LocalWriteFilter(ObjectMapper mapper) {
    this.mapper = mapper;
  }

  @Override
  protected boolean shouldNotFilter(HttpServletRequest request) {
    return !CREATE.matches(request) && !DELETE.matches(request);
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws IOException, ServletException {
    // A cross-origin browser cannot send this header without a successful preflight.
    if (!"1".equals(request.getHeader("X-Geoatlas-Write")) || !isLocalOrigin(request)) {
      new ApiError("forbidden", "Запись доступна только из локального Геоатласа.")
          .write(mapper, response, 403);
      return;
    }
    chain.doFilter(request, response);
  }

  private static boolean isLocalOrigin(HttpServletRequest request) {
    String origin = request.getHeader(HttpHeaders.ORIGIN);
    if (origin == null) return true; // Local HTTP clients still need the write header.
    boolean defaultPort =
        request.isSecure() ? request.getServerPort() == 443 : request.getServerPort() == 80;
    String authority = request.getServerName() + (defaultPort ? "" : ":" + request.getServerPort());
    return (request.getScheme() + "://" + authority).equals(origin);
  }
}
