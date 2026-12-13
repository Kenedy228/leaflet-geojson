package com.github.gis.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.gis.api.ApiError;
import java.io.IOException;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.WebSecurityCustomizer;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.firewall.StrictHttpFirewall;
import org.springframework.web.cors.DefaultCorsProcessor;
import org.springframework.web.filter.CorsFilter;
import org.springframework.web.servlet.handler.HandlerMappingIntrospector;

@Configuration(proxyBeanMethods = false)
public class SecurityConfiguration {
  @Bean
  SecurityFilterChain security(HttpSecurity http, ObjectMapper mapper) throws Exception {
    // Keep the firewall, response headers and CORS. Local writes use a stateless browser check.
    return http.csrf(AbstractHttpConfigurer::disable)
        .logout(AbstractHttpConfigurer::disable)
        .requestCache(AbstractHttpConfigurer::disable)
        .securityContext(AbstractHttpConfigurer::disable)
        .sessionManagement(AbstractHttpConfigurer::disable)
        .anonymous(AbstractHttpConfigurer::disable)
        .servletApi(AbstractHttpConfigurer::disable)
        .cors(Customizer.withDefaults())
        .addFilterAfter(new LocalWriteFilter(mapper), CorsFilter.class)
        .build();
  }

  @Bean
  CorsFilter corsFilter(HandlerMappingIntrospector introspector, ObjectMapper mapper) {
    var filter = new CorsFilter(introspector);
    filter.setCorsProcessor(
        new DefaultCorsProcessor() {
          @Override
          protected void rejectRequest(ServerHttpResponse response) throws IOException {
            response.setStatusCode(org.springframework.http.HttpStatus.FORBIDDEN);
            response
                .getHeaders()
                .setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
            response.getHeaders().setCacheControl("no-store");
            response.getBody().write(mapper.writeValueAsBytes(ApiError.forStatus(403)));
          }
        });
    return filter;
  }

  @Bean
  FilterRegistrationBean<CorsFilter> corsServletRegistration(CorsFilter corsFilter) {
    // Only the security chain owns this filter; do not register a second servlet filter.
    var registration = new FilterRegistrationBean<>(corsFilter);
    registration.setEnabled(false);
    return registration;
  }

  @Bean
  WebSecurityCustomizer rejectedRequests(ObjectMapper mapper) {
    var firewall = new StrictHttpFirewall();
    // Reject DNS rebinding: a public hostname must never become this application's origin.
    firewall.setAllowedHostnames(
        host -> host.equals("127.0.0.1") || host.equalsIgnoreCase("localhost"));
    return web ->
        web.httpFirewall(firewall)
            .requestRejectedHandler(
                (request, response, exception) ->
                    ApiError.forStatus(400).write(mapper, response, 400));
  }
}
