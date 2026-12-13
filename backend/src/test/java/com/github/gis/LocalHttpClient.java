package com.github.gis;

import java.net.http.HttpClient;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.http.client.JdkClientHttpRequestFactory;

final class LocalHttpClient {
  static TestRestTemplate withWrites(int port) {
    var http = HttpClient.newHttpClient();
    var client =
        new TestRestTemplate(
            new RestTemplateBuilder()
                .rootUri("http://127.0.0.1:" + port)
                .requestFactory(() -> new JdkClientHttpRequestFactory(http)));
    client
        .getRestTemplate()
        .getInterceptors()
        .add(
            (request, body, execution) -> {
              request.getHeaders().set("X-Geoatlas-Write", "1");
              return execution.execute(request, body);
            });
    return client;
  }
}
